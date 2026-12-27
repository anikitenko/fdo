#!/bin/sh
set -eu
umask 077
here=$(cd "$(dirname "$0")" && pwd)
nodebin=/Users/alexvwan/.nvm/versions/node/v24.22.3/bin
cd "${ROSE_SNAPSHOT:-/private/tmp/rose-r4.PfRxMH6X}"
empty=$(mktemp -d /private/tmp/rose-shell.XXXXXXXX)
trap 'rmdir "$empty" 2>/dev/null || true' EXIT
env -i HOME="$empty" CODEX_HOME="$empty" TMPDIR=/private/tmp PATH="$nodebin:/usr/bin:/bin:/usr/sbin:/sbin" "$nodebin/node" "$here/launcher.cjs" "$@"
