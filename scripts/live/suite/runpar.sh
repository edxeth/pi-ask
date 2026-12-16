#!/usr/bin/env bash
# Run the jobs in jobs.txt (NAME|COMMAND per line) 8 at a time.
# Each job logs to $PI_ASK_LIVE_DIR/suite-out/logs/_log_NAME.txt; exit codes go to logs/_status.txt.
set -u
cd "$(dirname "${BASH_SOURCE[0]}")"
out="${PI_ASK_LIVE_DIR:-${TMPDIR:-/tmp}/pi-ask-live}/suite-out"
logs="$out/logs"
mkdir -p "$logs"
rm -f "$logs/_status.txt"
run() {
	local name="${1%%|*}" cmd="${1#*|}"
	bash -c "$cmd" > "$LOGS/_log_$name.txt" 2>&1
	echo "$name exit $?" >> "$LOGS/_status.txt"
}
export -f run
export LOGS="$logs"
xargs -P 8 -d '\n' -I{} bash -c 'run "$1"' _ {} < jobs.txt
echo DONE > "$out/_log_done.txt"
