"""Install a freshly built session profile using one native administrator dialog."""
import argparse
import hashlib
import os
from pathlib import Path
import shlex
import subprocess

from build import INSTALL

FILES = ('session', 'libssl.4.dylib', 'libcrypto.4.dylib', 'legacy.dylib',
         'fdo-sstpc-connect', 'COPYING-sstp-client')
ENTRY = '/usr/local/libexec/fdo-sstpc-connect'


def install_script(bundle):
    # Only these destinations can be installed. Verify the actual privileged
    # copies against the hashes of the bytes selected before authorization.
    commands = ["""set -eu
export PATH=/usr/bin:/bin:/usr/sbin:/sbin
umask 077
safe_dir() {
    [ ! -L "$1" ] && [ -d "$1" ] && [ "$(stat -f %u "$1")" = 0 ] &&
    [ $((0$(stat -f %Lp "$1") & 0022)) -eq 0 ]
}
for dir in /Library /Library/PrivilegedHelperTools /usr /usr/local; do safe_dir "$dir"; done
if [ ! -e /usr/local/libexec ]; then mkdir -m 755 /usr/local/libexec; fi
safe_dir /usr/local/libexec""",
        f'dest={shlex.quote(INSTALL)}', f'entry={shlex.quote(ENTRY)}',
        'for path in "$dest" "$entry"; do [ ! -e "$path" ] && [ ! -L "$path" ] || { echo "Destination already exists" >&2; exit 1; }; done',
        'mkdir -m 700 "$dest"',
        # This invocation owns the newly created directory. Remove only its
        # known files on failure. Never replace an existing installation.
        'cleanup() { for file in ' + ' '.join(FILES) + '; do rm -f "$dest/$file"; done; rmdir "$dest"; }',
        'trap cleanup EXIT']
    for name in FILES:
        source = bundle / name
        if source.is_symlink() or not source.is_file():
            raise ValueError(f'Expected a regular file for {name}')
        digest = hashlib.sha256(source.read_bytes()).hexdigest()
        mode = '644' if name.startswith('COPYING') else '755'
        commands += [f'/usr/bin/install -o root -g wheel -m {mode} {shlex.quote(str(source))} "$dest/{name}"',
                     f'actual=$(/usr/bin/shasum -a 256 "$dest/{name}")',
                     f'[ "${{actual%% *}}" = {digest} ]']
    commands += ['chmod 755 "$dest"', 'ln -s "$dest/fdo-sstpc-connect" "$entry"', 'trap - EXIT']
    return '\n'.join(commands)


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('bundle', type=Path)
    args = p.parse_args()
    if os.geteuid() == 0:
        p.error('Run as the logged-in developer')
    script = install_script(args.bundle.resolve())
    subprocess.run(['/usr/bin/osascript', '-e',
                    'on run argv\n do shell script (item 1 of argv) with administrator privileges\nend run',
                    script], check=True)
