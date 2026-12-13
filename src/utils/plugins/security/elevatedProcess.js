import {createHash, randomUUID} from 'node:crypto';
import {launchUac, windowsLaunchPacket} from './windowsElevation';
import {spawn} from 'node:child_process';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {createServer} from 'node:net';
import {mkdtempSync, rmSync} from 'node:fs';

// The privileged supervisor owns the target PID. Losing its control connection
// terminates the foreground child even if the Electron host has already exited.
const supervisor = `
use strict;
use warnings;
use IO::Socket::UNIX;
use POSIX qw(:sys_wait_h);
use Digest::SHA qw(sha256_hex);
my ($dir, $digest, $size) = @ARGV;
sub channel {
    return IO::Socket::UNIX->new(Type => SOCK_STREAM, Peer => "$dir/$_[0]") or die "connect";
}
my $control = channel("control");
open STDIN, "<&", channel("input") or die "stdin";
open STDOUT, ">&", channel("output") or die "stdout";
open STDERR, ">&", channel("error") or die "stderr";

%ENV = (PATH => "/usr/bin:/bin:/usr/sbin:/sbin");

my $packet = "";
while (length($packet) < $size) {
    sysread($control, $packet, $size - length($packet), length($packet)) or exit 1;
}
exit 1 unless sha256_hex($packet) eq $digest;
my ($cwd, $command, @args) = split(chr(0), $packet, -1);
chdir $cwd or die "cwd";
pipe(my $reader, my $writer) or die "pipe";
my $pid = fork();
die "fork" unless defined $pid;
if (!$pid) {
    close $reader; close $control;
    $SIG{TERM} = "DEFAULT";
    # A default handler cannot receive TERM while it is masked by the launcher.
    POSIX::sigprocmask(POSIX::SIG_UNBLOCK(), POSIX::SigSet->new(POSIX::SIGTERM()))
        or do {syswrite($writer, "E"); POSIX::_exit(127)};
    exec {$command} $command, @args or do {syswrite($writer, "E"); POSIX::_exit(127)};
}
close $writer;
my $failed;
my $count = sysread($reader, $failed, 1);
close $reader;
local $SIG{PIPE} = "IGNORE";
if (defined($count) && !$count) { syswrite($control, "S"); }
while (waitpid($pid, WNOHANG) == 0) {
    my $bits = ""; vec($bits, fileno($control), 1) = 1;
    if (select($bits, undef, undef, 0.05) > 0) {
        my $signal;
        if (!sysread($control, $signal, 1) || $signal eq "K") {kill "KILL", $pid;}
        elsif ($signal eq "T") {kill "TERM", $pid;}
    }
}
my $status = $?;
syswrite($control, "X$status\\n");
`;

const shellQuote = value => "'" + value.replaceAll("'", "'\\''") + "'";
const appleQuote = value => '"' + value.replaceAll('\\','\\\\').replaceAll('"','\\"') + '"';

export function launchElevated(plan, prompt, authorize) {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.stdin = new PassThrough();
    const windows = process.platform === 'win32';
    const dir = windows ? 'fdo-' + randomUUID() : mkdtempSync('/tmp/fdo-session-');
    const packet = windows ? windowsLaunchPacket(plan) : Buffer.from([plan.cwd, plan.command, ...plan.args].join('\0'));
    const channel = name => windows ? '\\\\.\\pipe\\' + dir + '-' + name : dir + '/' + name;
    if (windows) child.stdin = null;
    const servers = [], sockets = [];
    let controller, launcher, stopped = false, started = false, status, errorCode;
    child.kill = signal => {
        stopped = true;
        if (started) controller?.write(signal === 'SIGKILL' ? 'K' : 'T');
        else {controller?.destroy(); launcher?.kill();}
    };
    async function listen(name, accept) {
        const server = createServer(socket => {
            server.close();
            sockets.push(socket);
            socket.on('error', () => {});
            accept(socket);
        });
        servers.push(server);
        await new Promise((resolve,reject) => server.once('error',reject).listen(channel(name),resolve));
    }
    async function run() {
        const drains = [];
        const output = stream => socket => {
            drains.push(new Promise(resolve => socket.once('close', resolve)));
            socket.pipe(stream);
        };
        try {
            await Promise.all([
                windows ? null : listen('input', socket => child.stdin.pipe(socket)),
                listen('output', output(child.stdout)), listen('error', output(child.stderr)),
                listen('control', socket => {
                    controller = socket;
                    let pending = '';
                    socket.on('data', data => {
                        pending += data.toString('ascii');
                        if (pending.startsWith('S')) {started = true; pending = pending.slice(1); child.emit('spawn');}
                        if (/^X-?\d+\n$/.test(pending)) status = Number(pending.slice(1));
                    });
                    try {
                        authorize();
                        if (stopped) return socket.destroy();
                        if (windows) {
                            const size = Buffer.alloc(4);
                            size.writeUInt32LE(packet.length);
                            socket.write(size);
                        }
                        socket.write(packet);
                    }
                    catch (error) {errorCode = error.code; socket.destroy();}
                }),
            ]);
            if (stopped) throw new Error();
            authorize();
            const options = {env:{PATH:'/usr/bin:/bin'}, stdio:['pipe','ignore','pipe']};
            if (windows) {
                launcher = launchUac(dir, packet);
            } else {
                const digest = createHash('sha256').update(packet).digest('hex');
                const args = ['/usr/bin/perl','-e',supervisor,'--',dir,digest,String(packet.length)];
                if (process.platform === 'linux') {
                    launcher = spawn('/usr/bin/pkexec', ['--disable-internal-agent', ...args], options);
                    launcher.stdin.end();
                } else {
                    const command = ['/usr/bin/env','-i','PATH=/usr/bin:/bin',...args].map(shellQuote).join(' ');
                    launcher = spawn('/usr/bin/osascript', ['-'], options);
                    launcher.stdin.on('error', () => {});
                    launcher.stdin.end('do shell script '+appleQuote(command)+' with administrator privileges with prompt '+appleQuote(prompt));
                }
            }
            let diagnostic = '';
            launcher.stderr.on('data', data => {diagnostic = (diagnostic + data).slice(-256);});
            const code = await new Promise((resolve,reject) => launcher.once('error',reject).once('close',resolve));
            if (!started && !errorCode) {
                if (code === 126 || /\(-128\)/.test(diagnostic)) errorCode = 'CANCELLED';
                else if (code === 127 || /\(-60005\)/.test(diagnostic)) errorCode = 'ACCESS_DENIED';
                else errorCode = 'PROCESS_SPAWN_FAILED';
            }
            await Promise.all(drains);
        } catch (error) {errorCode ||= error.code === 'ENOENT' ? 'HOST_UNSUPPORTED' : error.code || 'PROCESS_SPAWN_FAILED';}
        finally {
            for (const server of servers) server.close();
            for (const socket of sockets) socket.destroy();
            if (!windows) rmSync(dir,{recursive:true,force:true});
            if (!started) child.emit('error', Object.assign(new Error(), {code:errorCode}));
            if (windows) {
                child.emit('close', status ?? null, null);
                return;
            }
            const signal = status & 127;
            const signals = require('node:os').constants.signals;
            child.emit('close', Number.isInteger(status) && !signal ? status >> 8 : null,
                Object.keys(signals).find(name => signals[name] === signal) || null);
        }
    }
    void run();
    return child;
}
