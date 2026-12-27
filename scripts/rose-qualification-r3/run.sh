#!/bin/sh
set -eu
here=$(cd "$(dirname "$0")" && pwd)
nodebin=/Users/alexvwan/.nvm/versions/node/v24.22.3/bin
cd "${3:-/private/tmp/rose-r3.qdrlPsAn}"
work=$(mktemp -d /private/tmp/rose-q3.XXXXXXXX)
mkdir "$work/home" "$work/empty"
echo "$work"
exec env -i PATH="$nodebin:/usr/bin:/bin:/usr/sbin:/sbin" HOME="$work/home" CODEX_HOME="$work/empty" TMPDIR="$TMPDIR" "$nodebin/node" "$here/offline.cjs" "$1" "$2"
