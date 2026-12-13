import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { lstatSync, mkdtempSync, rmSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { constants } from 'node:os';
import { fault } from './processOperationPlan';

// The OS approves a digest of one immutable packet. After the handshake only
// single-use slot indices and termination signals can cross the control channel.
export const supervisorSource = String.raw`
use strict;
use warnings;
use IO::Socket::UNIX;
use IO::Select;
use POSIX qw(:sys_wait_h);
use Digest::SHA qw(sha256_hex);
use MIME::Base64 qw(encode_base64);
use JSON::PP qw(decode_json);
my ($path,$digest) = @ARGV;
%ENV = (PATH => "/usr/bin:/bin:/usr/sbin:/sbin");
# Bind a proof of the helper's OS identity without putting the secret in argv.
open my $rng, "<", "/dev/urandom" or die "entropy";
read($rng,my $bytes,32) == 32 or die "entropy";
close $rng;
my $nonce = unpack("H*", $bytes);
my $local = $path.".".substr(sha256_hex($nonce),0,40);
my $socket = IO::Socket::UNIX->new(Type => SOCK_STREAM, Local => $local, Peer => $path) or die "connect";
$socket->autoflush(1);
print $socket "$nonce\n";
alarm 15;
my $packet = <$socket>;
exit 1 unless defined $packet && sha256_hex($packet) eq $digest;
my $plans = decode_json($packet)->{commands};
undef $packet;
alarm 0;
my (%running, %pipes, %used);
my $poll = IO::Select->new($socket);
my $parent = $$;
sub shutdown_all {
    for my $pid (values %running) {kill "KILL", $pid; waitpid($pid,0);}
    %running = ();
}
END {shutdown_all() if $$ == $parent;}
$SIG{PIPE} = $SIG{TERM} = $SIG{HUP} = sub {exit 1};
# An authorization launcher can block TERM. The mask survives both fork
# and exec, independently of the signal disposition reset in start_slot.
my $previous = POSIX::SigSet->new();
POSIX::sigprocmask(POSIX::SIG_UNBLOCK(), POSIX::SigSet->new(POSIX::SIGTERM()), $previous)
    or die "signal mask";
my $blocked = $previous->ismember(POSIX::SIGTERM()) ? 1 : 0;
sub start_slot {
    my ($slot) = @_;
    my $entry = $plans->[$slot];
    die "denied" if !$entry || $used{$slot}++;
    pipe(my $out,my $ow) or die "pipe";
    pipe(my $err,my $ew) or die "pipe";
    pipe(my $check,my $cw) or die "pipe";
    my $pid = fork();
    die "fork" unless defined $pid;
    if (!$pid) {
        close $socket; close $check;
        $SIG{PIPE} = $SIG{TERM} = $SIG{HUP} = "DEFAULT";
        open STDIN, "<", "/dev/null" or POSIX::_exit(126);
        open STDOUT, ">&", $ow or POSIX::_exit(126);
        open STDERR, ">&", $ew or POSIX::_exit(126);
        my ($cwd,$cmd,@args) = @$entry;
        utf8::encode($_) for ($cwd,$cmd,@args);
        if (chdir $cwd) {exec {$cmd} $cmd, @args;}
        syswrite($cw, $!{ENOENT} ? "N" : $!{EACCES} ? "P" : "E");
        POSIX::_exit(127);
    }
    $running{$slot} = $pid;
    close $cw; close $ow; close $ew;
    my $error;
    my $n = sysread($check,$error,1);
    close $check;
    if ($n) {print $socket "$slot F $error\n";}
    else {print $socket "$slot S\n";}
    $pipes{fileno($out)} = [$slot,"O"];
    $pipes{fileno($err)} = [$slot,"E"];
    $poll->add($out,$err);
}
sub drain {
    my ($fd) = @_;
    my ($slot,$stream) = @{$pipes{fileno($fd)}};
    my $chunk;
    if (sysread($fd,$chunk,16384)) {
        print $socket "$slot $stream ",encode_base64($chunk,""),"\n";
        return 1;
    }
    delete $pipes{fileno($fd)};
    $poll->remove($fd); close $fd;
    return 0;
}
print $socket "READY $blocked\n";
my $buffer = "";
while (1) {
    for my $fd ($poll->can_read(0.04)) {
        if ($fd != $socket) {drain($fd); next;}
        my $chunk;
        sysread($socket,$chunk,512) or exit 0;
        $buffer .= $chunk;
        while ($buffer =~ s/^([^\n]*)\n//) {
            my $line = $1;
            if ($line eq "Q") {
                die "active child" if keys %running;
                undef $plans;
                print $socket "RELEASED\n";
                close $socket;
                exit 0;
            }
            die "invalid" unless $line =~ /^([RTK]) ([0-9]{1,2})$/;
            my ($action,$slot) = ($1,0+$2);
            if ($action eq "R") {start_slot($slot);}
            elsif (my $pid = $running{$slot}) {my $sig = $action eq "T" ? "TERM" : "KILL"; kill $sig, $pid;}
        }
        die "invalid" if length $buffer > 8;
    }
    for my $slot (keys %running) {
        next if waitpid($running{$slot},WNOHANG) == 0;
        my $status = $?;
        delete $running{$slot};
        for my $fd ($poll->handles) {
            next if $fd == $socket || $pipes{fileno($fd)}[0] != $slot;
            while (IO::Select->new($fd)->can_read(0) && drain($fd)) {}
            if (defined fileno($fd)) {delete $pipes{fileno($fd)}; $poll->remove($fd); close $fd;}
        }
        print $socket "$slot X $status\n";
    }
}
`;

const quote = (text) => "'" + text.replaceAll("'", "'\\''") + "'";
function launchSupervisor(args, prompt) {
    const options = { env: { PATH: '/usr/bin:/bin' }, stdio: ['pipe', 'ignore', 'pipe'] };
    if (process.platform === 'linux') {
        const child = spawn('/usr/bin/pkexec', ['--disable-internal-agent', ...args], options);
        child.stdin.end();
        return child;
    }
    const apple = (str) => '"' + str.replaceAll('\\', '\\\\').replaceAll('"', '\\"') + '"';
    const command = ['/usr/bin/env', '-i', 'PATH=/usr/bin:/bin', ...args].map(quote).join(' ');
    const child = spawn('/usr/bin/osascript', ['-'], options);
    child.stdin.on('error', () => {});
    child.stdin.end(
        'do shell script ' + apple(command) + ' with administrator privileges with prompt ' + apple(prompt),
    );
    return child;
}

export async function openPosixApproval(entries, prompt, signal, launcher = launchSupervisor) {
    signal.throwIfAborted();
    // Salt the commitment so argv does not expose a guessable hash of credentials.
    const packet = Buffer.from(
        JSON.stringify({
            salt: randomBytes(32).toString('hex'),
            commands: entries.map(({ plan, elevated }) => (elevated ? [plan.cwd, plan.command, ...plan.args] : null)),
        }) + '\n',
    );
    const digest = createHash('sha256').update(packet).digest('hex');
    const expectedUid = launcher === launchSupervisor ? 0 : process.getuid();
    const dir = mkdtempSync('/tmp/fdo-operation-');
    const server = createServer();
    let socket,
        helper,
        finished = false,
        ready = false,
        closing = false,
        releaseRequested = false,
        acknowledged = false,
        stderr = '';
    const children = new Map(),
        used = new Set();
    let resolveRelease;
    const released = new Promise((resolve) => {
        resolveRelease = resolve;
    });
    const abort = () => {
        closing = true;
        socket?.destroy();
        helper?.kill();
        packet.fill(0);
    };
    function launch(slot) {
        if (closing || !ready || socket.destroyed || !entries[slot]?.elevated || used.has(slot))
            throw fault('ACCESS_DENIED');
        used.add(slot);
        const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough() });
        child.kill = (sign) => socket.write((sign === 'SIGKILL' ? 'K ' : 'T ') + slot + '\n');
        children.set(slot, child);
        socket.write('R ' + slot + '\n');
        return child;
    }
    async function release() {
        if (!closing) {
            closing = true;
            releaseRequested = true;
            socket.end('Q\n');
        }
        if (!(await released)) throw fault('RELEASE_FAILED');
    }
    function finish(confirmed = false) {
        if (finished) return;
        finished = true;
        signal.removeEventListener('abort', abort);
        closing = true;
        server.close();
        socket?.destroy();
        packet.fill(0);
        try {
            rmSync(dir, { recursive: true, force: true });
        } catch {
            confirmed = false;
        }
        for (const child of children.values()) {
            if (!child.started) child.emit('error', fault('PROCESS_SPAWN_FAILED'));
            child.emit('close', null, null);
        }
        children.clear();
        resolveRelease(confirmed);
        // The unprivileged authorization UI may outlive the helper. It no
        // longer owns the plan or the control channel after acknowledged EOF.
        if (helper && helper.exitCode === null && helper.signalCode === null) {
            const timer = setTimeout(() => helper.kill('SIGTERM'), 2000);
            timer.unref?.();
            helper.once('close', () => clearTimeout(timer));
        }
    }
    try {
        await new Promise((resolve, reject) => server.once('error', reject).listen(dir + '/control', resolve));
        signal.throwIfAborted();
        return await new Promise((resolve, reject) => {
            signal.addEventListener('abort', abort, { once: true });
            server.on('connection', (connection) => {
                if (socket || closing) return connection.destroy();
                socket = connection;
                server.close();
                socket.on('error', () => socket.destroy());
                socket.once('end', () => {
                    if (ready) finish(releaseRequested && acknowledged && children.size === 0);
                });
                socket.once('close', () => {
                    if (ready) finish();
                });
                let pending = '',
                    authenticated = false;
                socket.on('data', (chunk) => {
                    pending += chunk.toString('ascii');
                    for (;;) {
                        const end = pending.indexOf('\n');
                        if (end < 0) {
                            if (pending.length > 32768) abort();
                            break;
                        }
                        const line = pending.slice(0, end);
                        pending = pending.slice(end + 1);
                        if (!authenticated) {
                            if (!/^[0-9a-f]{64}$/.test(line) || signal.aborted) return abort();
                            const proof = createHash('sha256').update(line).digest('hex').slice(0, 40);
                            try {
                                const peer = lstatSync(dir + '/control.' + proof);
                                if (!peer.isSocket() || peer.uid !== expectedUid) return abort();
                            } catch {
                                return abort();
                            }
                            authenticated = true;
                            socket.write(packet, () => packet.fill(0));
                        } else if (!ready && /^READY [01]$/.test(line)) {
                            if (signal.aborted) return abort();
                            ready = true;
                            signal.removeEventListener('abort', abort);
                            resolve({ launch, release, abort, inheritedTermBlocked: line === 'READY 1' });
                        } else if (line === 'RELEASED' && releaseRequested && !children.size) {
                            acknowledged = true;
                        } else {
                            const [id, event, value] = line.split(' '),
                                slot = Number(id);
                            const child = children.get(slot);
                            if (!child) return abort();
                            if (event === 'S') {
                                child.started = true;
                                child.emit('spawn');
                            }
                            if (event === 'F')
                                child.emit(
                                    'error',
                                    fault(
                                        value === 'N'
                                            ? 'PROCESS_SPAWN_ENOENT'
                                            : value === 'P'
                                              ? 'PROCESS_SPAWN_PERMISSION_DENIED'
                                              : 'PROCESS_SPAWN_FAILED',
                                    ),
                                );
                            if (event === 'O' || event === 'E')
                                child[event === 'O' ? 'stdout' : 'stderr'].write(Buffer.from(value, 'base64'));
                            if (event === 'X') {
                                children.delete(slot);
                                const status = Number(value),
                                    sig = status & 127;
                                const signalName = Object.keys(constants.signals).find(
                                    (name) => constants.signals[name] === sig,
                                );
                                child.emit('close', sig ? null : status >> 8, signalName || null);
                            }
                        }
                    }
                });
            });
            helper = launcher(['/usr/bin/perl', '-e', supervisorSource, '--', dir + '/control', digest], prompt);
            helper.stderr.on('data', (data) => {
                stderr = (stderr + data).slice(-256);
            });
            helper.once('error', () => reject(fault('HOST_UNSUPPORTED')));
            helper.once('close', (code) => {
                // The last socket frame can arrive after the launcher closes.
                // Never infer successful release from the launcher's exit code.
                if (ready && releaseRequested) return;
                finish();
                reject(fault(code === 126 || /\(-128\)/.test(stderr) ? 'CANCELLED' : 'ACCESS_DENIED'));
            });
        });
    } catch (error) {
        signal.removeEventListener('abort', abort);
        abort();
        finish();
        throw error;
    }
}
export const openProcessApproval = ['darwin', 'linux'].includes(process.platform) ? openPosixApproval : null;
