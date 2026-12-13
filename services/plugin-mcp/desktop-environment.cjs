// Electron on Linux needs the user's display session even when it opens no windows.
// MCP stdio clients intentionally omit these variables from their default environment.
function desktopEnvironment(platform = process.platform, environment = process.env) {
    // MCP owns the stdio pipes. Attaching to a console can redirect them on Windows.
    if (platform === 'win32') return {ELECTRON_NO_ATTACH_CONSOLE: '1'};
    if (platform !== 'linux') return {};
    const keys = ['DISPLAY', 'WAYLAND_DISPLAY', 'XDG_RUNTIME_DIR', 'XAUTHORITY'];
    return Object.fromEntries(keys.filter(key => environment[key]).map(key => [key, environment[key]]));
}
module.exports = {desktopEnvironment};
