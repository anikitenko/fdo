import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import path from 'node:path';

// Quote one argument for CommandLineToArgvW. ProcessStartInfo never uses cmd.exe.
export function quoteWindowsArgument(value) {
    return '"' + value.replace(/(\\*)"/g, '$1$1\\"').replace(/\\+$/, suffix => suffix + suffix) + '"';
}

export function windowsLaunchPacket(plan) {
    return Buffer.from(JSON.stringify({
        command: plan.command, cwd: plan.cwd,
        arguments: plan.args.map(quoteWindowsArgument).join(' '),
        input: Buffer.from(plan.input).toString('base64'),
    }));
}

// Only a random pipe name and a digest enter the UAC command line. Bind the
// approved request to the helper before accepting any data from the pipe.
export function windowsSupervisor(prefix, packet) {
    const digest = createHash('sha256').update(packet).digest('hex');
    return String.raw`
$ErrorActionPreference = 'Stop'
function Connect-Channel($name) {
    $pipe = [IO.Pipes.NamedPipeClientStream]::new('.', 'PREFIX-' + $name,
        [IO.Pipes.PipeDirection]::InOut, [IO.Pipes.PipeOptions]::Asynchronous,
        [Security.Principal.TokenImpersonationLevel]::Identification)
    $pipe.Connect(10000)
    return $pipe
}
$control = Connect-Channel 'control'
$stdout = Connect-Channel 'output'
$stderr = Connect-Channel 'error'
$reader = [IO.BinaryReader]::new($control)
$length = $reader.ReadInt32()
if ($length -ne LENGTH) { exit 1 }
$data = $reader.ReadBytes($length)
$hash = [BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($data)).Replace('-', '')
if ($hash -ne 'DIGEST') { exit 1 }
$plan = [Text.Encoding]::UTF8.GetString($data) | ConvertFrom-Json
$info = [Diagnostics.ProcessStartInfo]::new()
$info.FileName = $plan.command
$info.Arguments = $plan.arguments
$info.WorkingDirectory = $plan.cwd
$info.UseShellExecute = $false
$info.CreateNoWindow = $true
$info.RedirectStandardInput = $true
$info.RedirectStandardOutput = $true
$info.RedirectStandardError = $true
$info.EnvironmentVariables.Clear()
$info.EnvironmentVariables['SystemRoot'] = $env:SystemRoot
$info.EnvironmentVariables['PATH'] = [Environment]::SystemDirectory
$child = [Diagnostics.Process]::Start($info)
try {
    $control.WriteByte(83)
    $outTask = $child.StandardOutput.BaseStream.CopyToAsync($stdout)
    $errTask = $child.StandardError.BaseStream.CopyToAsync($stderr)
    $bytes = [Convert]::FromBase64String($plan.input)
    $inputTask = $child.StandardInput.BaseStream.WriteAsync($bytes, 0, $bytes.Length)
    $stop = $control.ReadAsync([byte[]]::new(1), 0, 1)
    $closed = $false
    while (!$child.WaitForExit(30)) {
        if ($stop.IsCompleted) { $child.Kill(); $child.WaitForExit(); break }
        if (!$closed -and $inputTask.IsCompleted) { $child.StandardInput.Close(); $closed = $true }
    }
    $outTask.Wait()
    $errTask.Wait()
    $result = [Text.Encoding]::ASCII.GetBytes('X' + $child.ExitCode + [char]10)
    $control.Write($result, 0, $result.Length)
} finally {
    if (!$child.HasExited) { $child.Kill() }
    $child.Dispose()
    $stdout.Dispose()
    $stderr.Dispose()
    $control.Dispose()
}
`.replace('PREFIX', prefix).replace('LENGTH', String(packet.length)).replace('DIGEST', digest);
}

export function launchUac(prefix, packet) {
    const executable = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const encoded = Buffer.from(windowsSupervisor(prefix, packet), 'utf16le').toString('base64');
    const script = `
        $ErrorActionPreference = 'Stop'
        try {
            $helper = Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') -Verb RunAs -PassThru -ArgumentList '-NoProfile -NonInteractive -WindowStyle Hidden -EncodedCommand ENCODED'
            $helper.WaitForExit()
            exit $helper.ExitCode
        } catch {
            $cause = $_.Exception
            while ($cause) {
                if ($cause.NativeErrorCode -eq 1223) { exit 126 }
                $cause = $cause.InnerException
            }
            exit 127
        }
    `.replace('ENCODED', encoded);
    return spawn(executable, ['-NoProfile', '-NonInteractive', '-Command', script],
        {windowsHide:true, stdio:['ignore','ignore','pipe']});
}
