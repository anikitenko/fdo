"""Build as the logged-in developer. Root installation is a separate OS action."""
import argparse
import hashlib
import ipaddress
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile

HERE = Path(__file__).resolve().parent
INSTALL = "/Library/PrivilegedHelperTools/net.flexdevops.sstpc"
SOURCE_SHA = "2011b1f1b5c65476280caff6876175678c17a7ae79fa3b92e4197570ab0b35b1"


def run(*args, **options):
    subprocess.run(args, check=True, **options)


def replace_once(path, before, after):
    text = path.read_text()
    if text.count(before) != 1:
        raise ValueError(f"Unsupported upstream source in {path.name}")
    path.write_text(text.replace(before, after))


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--source", type=Path, required=True)
    p.add_argument("--output", type=Path, required=True)
    p.add_argument("--account", required=True)
    p.add_argument("--endpoint", required=True, help="IPv4 address:port")
    p.add_argument("--cert-warn", action="store_true", help="Accept server certificate verification failures")
    args = p.parse_args()
    host, port = args.endpoint.rsplit(":", 1)
    ipaddress.IPv4Address(host)
    if not port.isdecimal() or not 0 < int(port) < 65536 or not re.fullmatch(r"[A-Za-z0-9._@-]{1,100}", args.account):
        p.error("Invalid account or endpoint")
    if os.geteuid() == 0 or hashlib.sha256(args.source.read_bytes()).hexdigest() != SOURCE_SHA:
        p.error("Run unprivileged with the original 1.0.21 release archive")
    out = args.output.resolve()
    out.mkdir(mode=0o700, exist_ok=False)
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        run("/usr/bin/tar", "-xzf", args.source.resolve(), "-C", work)
        src = work / "sstp-client-1.0.21"
        def prefix(name):
            return Path(subprocess.check_output(["brew", "--prefix", name], text=True).strip())
        ssl, event = prefix("openssl@4"), prefix("libevent")
        client = src / "src/sstp-client.c"
        replace_once(client, 'int main(int argc, char *argv[])', 'int sstpc_main(int argc, char *argv[])')
        replace_once(client, 'log_info("Connection Established");',
                     'extern void fdo_sstp_established(void); fdo_sstp_established(); log_info("Connection Established");')
        # The 1.0.21 verifier chooses chain OR legacy CN checks. For the
        # strict IPv4 profile require chain validation and an IP SAN match.
        if not args.cert_warn:
            stream = src / 'src/sstp-stream.c'
            replace_once(stream, '#include <openssl/ssl.h>', '#include <openssl/ssl.h>\n#include <openssl/x509v3.h>')
            replace_once(stream, '    /* Verify the certificate chain */',
                         '    if (X509_check_ip_asc(peer, ' + json.dumps(host) + ', 0) != 1) goto done;\n'
                         '    /* Verify the certificate chain */')
        profile = [f'#define FDO_INSTALL_DIR {json.dumps(INSTALL)}',
                   f'#define FDO_ACCOUNT {json.dumps(args.account)}', f'#define FDO_ENDPOINT {json.dumps(args.endpoint)}']
        if args.cert_warn:
            profile.append('#define FDO_CERT_WARN 1')
        (src / 'src/profile.h').write_text('\n'.join(profile) + '\n')
        # Link the main function into the upstream executable, outside its TU.
        obj = work / 'session.o'
        run('/usr/bin/cc', '-Wall', '-Wextra', '-Werror', '-O2', '-I', src / 'src', '-c', HERE / 'session.c', '-o', obj)
        # This release's pkg.m4 requires a pkg-config executable even for
        # explicitly supplied libevent flags. Modern pkg.m4 accepts the flags.
        configure = src / 'configure'
        for variable in ['LIBEVENT_CFLAGS', 'LIBEVENT_LIBS']:
            prefix = 'if test -n "$PKG_CONFIG"; then\n    if test -n "$' + variable + '"; then'
            replace_once(configure, prefix, prefix.replace('test -n "$PKG_CONFIG"', 'test -n "$PKG_CONFIG" || test -n "$' + variable + '"', 1))
        run('./configure', '--disable-ppp-plugin', '--disable-shared', '--enable-static',
            '--with-runtime-dir=/private/var/run/fdo-sstpc', '--with-system-ca-path=/etc/ssl/certs',
            '--with-openssl=' + str(ssl), cwd=src, env={**os.environ,
                'LIBEVENT_CFLAGS': '-I' + str(event / 'include'), 'LIBEVENT_LIBS': str(event / 'lib/libevent.a')})
        # Use a target-specific linker variable; configure probes and library
        # link steps must never pick up the session's main function.
        with (src/'src/Makefile').open('a') as f:
            f.write('\nsstpc: LDFLAGS += ' + str(obj) + '\n')
        run('make', '-j4', cwd=src)
        shutil.copy2(src / 'src/sstpc', out / 'session')
        for name in ['libssl.4.dylib', 'libcrypto.4.dylib']:
            shutil.copy2(ssl / 'lib' / name, out / name)
        shutil.copy2(ssl / 'lib/ossl-modules/legacy.dylib', out / 'legacy.dylib')
        for binary in out.iterdir():
            binary.chmod(0o755)
            lines = subprocess.check_output(['/usr/bin/otool', '-L', binary], text=True).splitlines()[1:]
            changes = []
            for line in lines:
                dep = line.strip().split(' (', 1)[0]
                if dep.startswith(('/usr/lib/', '/System/Library/')):
                    continue
                name = Path(dep).name
                if name not in ['libssl.4.dylib', 'libcrypto.4.dylib', 'legacy.dylib']:
                    raise ValueError(f'Unexpected Mach-O dependency: {dep}')
                if name != binary.name:
                    changes.extend(['-change', dep, INSTALL + '/' + name])
            if binary.suffix == '.dylib':
                changes.extend(['-id', INSTALL + '/' + binary.name])
            if changes:
                run('/usr/bin/install_name_tool', *changes, binary)
            run('/usr/bin/codesign', '--force', '--sign', '-', binary)
            run('/usr/bin/codesign', '--verify', binary)
        shutil.copy2(HERE/'connect.py', out/'fdo-sstpc-connect')
        (out/'fdo-sstpc-connect').chmod(0o755)
        shutil.copy2(src/'COPYING', out/'COPYING-sstp-client')


if __name__ == '__main__':
    main()
