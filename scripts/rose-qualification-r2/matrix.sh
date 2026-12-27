#!/bin/sh
set -u
cd "$(dirname "$0")"
failed=0
for mode in unavailable named mock ambiguous modified insufficient opaque stalled; do
    sh run.sh "$mode" astra &
    pid=$!
    sh run.sh "$mode" luna || failed=1
    wait "$pid" || failed=1
done
exit "$failed"
