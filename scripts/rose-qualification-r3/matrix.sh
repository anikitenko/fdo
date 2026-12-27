#!/bin/sh
set -u
cd "$(dirname "$0")"
failed=0
pids=""
count=0
join_controls() {
    for pid in $pids; do wait "$pid" || failed=1; done
    pids=""
    count=0
}
for mode in late mock interrupt stale stalled named opaque modified ambiguous insufficient unavailable unsupported; do
    for arm in astra luna; do
        if [ "$mode" = unsupported ] && [ "$arm" = luna ]; then continue; fi
        sh run.sh "$mode" "$arm" "${1:-/private/tmp/rose-r3.qdrlPsAn}" &
        pids="$pids $!"
        count=$((count+1))
        if [ "$count" = 3 ]; then join_controls; fi
    done
done
join_controls
exit "$failed"
