import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';

// Windows-MCP includes HWNDs but omits the owner relationship. Get just the
// foreground and root-owner handles from Windows, never window contents.
// No plugin, model, or MCP data enters the command or its arguments.
const readHandles = `
$ErrorActionPreference = 'Stop'
Add-Type -Name Window -Namespace Fdo -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern System.IntPtr GetForegroundWindow();
[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern System.IntPtr GetAncestor(System.IntPtr window, uint flag);
'@
$active = [Fdo.Window]::GetForegroundWindow()
$owner = [Fdo.Window]::GetAncestor($active, 3)
if ($active -eq [Fdo.Window]::GetForegroundWindow()) {
    Write-Output "$($active.ToInt64()) $($owner.ToInt64())"
}`;

export async function foregroundOwner(signal) {
    if (process.platform !== 'win32' || !process.env.SystemRoot) return null;
    const exe = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    try {
        const { stdout } = await promisify(execFile)(
            exe,
            ['-NoProfile', '-NonInteractive', '-Command', readHandles],
            { signal, windowsHide: true, timeout: 4000, maxBuffer: 4096 },
        );
        const pair = /^(\d+) (\d+)$/.exec(stdout.trim());
        return pair && { active: pair[1], owner: pair[2] };
    } catch {
        return null;
    }
}
