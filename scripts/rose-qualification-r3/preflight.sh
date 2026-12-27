#!/bin/sh
set -eu
here=$(cd "$(dirname "$0")" && pwd)
nodebin=/Users/alexvwan/.nvm/versions/node/v24.22.3/bin
cd "${1:-/private/tmp/rose-r3.qdrlPsAn}"
empty=$(mktemp -d /private/tmp/rose-check.XXXXXXXX)
exec env -i HOME="$empty" CODEX_HOME="$empty" TMPDIR="$TMPDIR" PATH="$nodebin:/usr/bin:/bin:/usr/sbin:/sbin" "$nodebin/node" "$here/preflight.cjs"
