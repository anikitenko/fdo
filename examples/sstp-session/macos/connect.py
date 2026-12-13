#!/usr/bin/python3 -I
"""Plugin transport. The OS prompts for administrator authorization on Connect."""
import os
from pathlib import Path
import signal
import socket
import struct
import subprocess
import sys
import tempfile
import time

HELPER = '/Library/PrivilegedHelperTools/net.flexdevops.sstpc/session'
AUTHORIZE = '''on run argv
  do shell script (quoted form of "/Library/PrivilegedHelperTools/net.flexdevops.sstpc/session" & " " & quoted form of (item 1 of argv)) with administrator privileges
end run'''


def connect(auth):
    if not 0 < len(auth) < 256 or any(c < 32 or c == 127 for c in auth):
        raise ValueError("Unsupported credential length or control character")
    if not os.path.isfile(HELPER):
        raise RuntimeError("Install the operator helper before connecting")
    with tempfile.TemporaryDirectory(prefix='fdo-sstp-', dir='/private/tmp') as directory, socket.socket(socket.AF_UNIX) as listener:
        path = str(Path(directory) / 'session')
        listener.bind(path)
        listener.listen(1)
        listener.settimeout(0.25)
        # The administrative command contains only a fixed binary and a quoted,
        # random socket pathname. The password and OTP travel over the socket.
        with subprocess.Popen(['/usr/bin/osascript', '-e', AUTHORIZE, path],
                              stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                              stderr=subprocess.DEVNULL) as approval:
            try:
                deadline = time.monotonic() + 120
                while time.monotonic() < deadline and approval.poll() is None:
                    try:
                        peer, _ = listener.accept()
                    except socket.timeout:
                        continue
                    with peer:
                        # Darwin LOCAL_PEERCRED is struct xucred, starting with
                        # uint32 version and uid. Authenticate before sending.
                        cred = peer.getsockopt(0, 1, 128)
                        if struct.unpack_from('=II', cred) != (0, 0):
                            continue
                        peer.sendall(struct.pack('!H', len(auth)))
                        peer.sendall(auth)
                        auth[:] = bytes(len(auth))
                        print('Starting SSTP session', flush=True)
                        ready = False
                        while True:
                            data = peer.recv(64)
                            if not data:
                                return 0 if ready and approval.wait(timeout=5) == 0 else 1
                            if b'R' in data and not ready:
                                print('Connection established', flush=True)
                                ready = True
                        # Closing this socket also stops the remote process group.
                raise RuntimeError("Administrator authorization was cancelled, failed or timed out")
            finally:
                if approval.poll() is None:
                    approval.terminate()


def main():
    if sys.argv[1:]:
        raise ValueError("No command arguments are accepted")
    if sys.stdin.isatty():
        raise ValueError("Use Connect in the FDO plugin. This helper accepts credential input only on stdin.")
    auth = bytearray(sys.stdin.buffer.read(256))
    return connect(auth)


if __name__ == '__main__':
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    try:
        sys.exit(main())
    except (KeyboardInterrupt, EOFError):
        sys.exit(1)
    except (OSError, RuntimeError, ValueError, subprocess.SubprocessError) as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
