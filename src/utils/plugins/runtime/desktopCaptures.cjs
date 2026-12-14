const { randomBytes } = require('node:crypto');

// A capability URL keeps the original resolution out of SDK messages and logs.
// No filesystem fallback and no persistent cache. Only FDO can issue a URL.
const captures = new Map();
let bytes = 0;
function remove(token) {
    bytes -= captures.get(token).data.length;
    captures.delete(token);
}

function clearDesktopCaptures(owner) {
    for (const [token, entry] of captures) {
        if (entry.owner === owner) remove(token);
    }
}

function storeDesktopCapture(owner, image, allowed) {
    if (!image || typeof image.data !== 'string' || image.data.length > 16 * 1024 * 1024) return;
    const data = Buffer.from(image.data, 'base64');
    const { mimeType } = image;
    const header = data.subarray(0, 8).toString('hex');
    if (!(mimeType === 'image/png' && header === '89504e470d0a1a0a') &&
        !(mimeType === 'image/jpeg' && header.startsWith('ffd8ff'))) return;
    while (captures.size >= 32 || bytes + data.length > 64 * 1024 * 1024) {
        remove(captures.keys().next().value);
    }
    const token = randomBytes(32).toString('hex');
    captures.set(token, { owner, data, mimeType, allowed });
    bytes += data.length;
    return 'static://desktop-capture/' + token;
}

function desktopCaptureResponse(request) {
    const token = /^static:\/\/desktop-capture\/([a-f0-9]{64})$/.exec(request.url)?.[1];
    const entry = captures.get(token);
    const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
    if (entry && request.method === 'GET') {
        try {
            if (entry.allowed()) {
                return new Response(entry.data, { headers: { ...headers, 'Content-Type': entry.mimeType } });
            }
        } catch {
            // Revoked or unavailable worker.
        }
        remove(token);
    }
    return new Response(null, { status: 404, headers });
}

module.exports = { storeDesktopCapture, clearDesktopCaptures, desktopCaptureResponse };
