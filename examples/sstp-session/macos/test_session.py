"""Exercise the native supervisor with a local peer and a synthetic SSTP worker."""
import os
from pathlib import Path
import socket
import struct
import subprocess
import sys
import tempfile
import unittest

from connect import connect
from install import install_script, FILES

HERE = Path(__file__).resolve().parent


@unittest.skipUnless(sys.platform == 'darwin' and os.geteuid() != 0, 'unprivileged macOS tests')
class SessionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls.tmp.cleanup)
        root = Path(cls.tmp.name)
        (root / 'profile.h').write_text('#define FDO_ACCOUNT "example"\n#define FDO_ENDPOINT "127.0.0.1:443"\n#define FDO_INSTALL_DIR "/var/empty"\n')
        # Replace only the euid gate in the unit-test object. Peer ownership
        # and the session transport use the real kernel. Never run this as root.
        (root / 'fixture.c').write_text("""
#include <unistd.h>
#include <signal.h>
#include <string.h>
uid_t fixture_euid(void) { return 0; }
void fdo_sstp_established(void);
int sstpc_main(int argc, char **argv) {
    const char *expected[] = {"sstpc", "--log-level", "4", "--log-stdout", "--ca-cert", "/etc/ssl/cert.pem",
        "--tls-ext", "--user", "example", "--password", "fake & code007", "127.0.0.1:443",
        "require-mschap-v2", "noauth", "noipdefault", "noccp", "refuse-eap", "refuse-pap",
        "refuse-mschap", "nodefaultroute", "usepeerdns"};
    if (argc != sizeof(expected)/sizeof(expected[0])) return 78;
    for (int i=0; i<argc; i++) if (strcmp(expected[i],argv[i])) return 78;
    signal(SIGTERM,SIG_DFL);
    fdo_sstp_established();
    for (;;) pause();
}
""")
        cls.exe = str(root / 'fixture')
        subprocess.run(['/usr/bin/cc', '-Dgeteuid=fixture_euid', '-Wall', '-Wextra', '-Werror',
                        '-I', str(root), '-c', HERE / 'session.c', '-o', root / 'session.o'], check=True)
        subprocess.run(['/usr/bin/cc', root / 'session.o', root / 'fixture.c', '-o', cls.exe], check=True)

    def exchange(self, payload, expected_status, expect_ready=False):
        with tempfile.TemporaryDirectory(prefix='fdo-sstp-', dir='/private/tmp') as directory:
            path = str(Path(directory) / 'session')
            with socket.socket(socket.AF_UNIX) as listener:
                listener.bind(path)
                listener.listen(1)
                listener.settimeout(4)
                with subprocess.Popen([self.exe, path]) as proc:
                    try:
                        peer, _ = listener.accept()
                        with peer:
                            peer.settimeout(4)
                            peer.sendall(payload)
                            self.assertEqual(peer.recv(1), b'R' if expect_ready else b'')
                        self.assertEqual(proc.wait(timeout=5), expected_status)
                    finally:
                        if proc.poll() is None: proc.kill()

    def test_ready_only_after_matching_argv_and_stop_on_socket_close(self):
        fake = b'fake & code007'
        self.exchange(struct.pack('!H', len(fake)) + fake, 0, True)

    def test_reject_bad_frames_before_worker(self):
        for frame in (b'\x00\x00', b'\x01\x00', b'\x00\x01\n'):
            with self.subTest(size=len(frame)):
                self.exchange(frame, 65)

    def test_reject_paths(self):
        for path in ('/private/tmp/unrelated', '/private/tmp/fdo-sstp-../../tmp/session'):
            self.assertEqual(subprocess.run([self.exe, path]).returncode, 64)

    def test_invalid_credentials_before_approval(self):
        for auth in (b'', b'x'*256, b'x\n'):
            with self.assertRaises(ValueError): connect(bytearray(auth))

    def test_installer_validates_each_privileged_copy(self):
        with tempfile.TemporaryDirectory() as directory:
            bundle = Path(directory)
            for name in FILES: (bundle/name).write_bytes(b'fixture')
            script = install_script(bundle)
            self.assertEqual(script.count('/usr/bin/shasum -a 256'), len(FILES))
            subprocess.run(['/bin/sh','-n'], input=script, text=True, check=True)
            (bundle/'session').unlink()
            (bundle/'session').symlink_to(bundle/'legacy.dylib')
            with self.assertRaises(ValueError): install_script(bundle)


if __name__ == '__main__':
    unittest.main()
