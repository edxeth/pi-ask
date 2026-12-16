#!/usr/bin/env bash
# Run every suite job one at a time. Logs and captures go to $PI_ASK_LIVE_DIR/suite-out.
set -u
cd "$(dirname "${BASH_SOURCE[0]}")"
out="${PI_ASK_LIVE_DIR:-${TMPDIR:-/tmp}/pi-ask-live}/suite-out"
mkdir -p "$out"
python3 baseline_set.py > "$out/_log_baseline.txt" 2>&1
for sz in "46 33" "46 18" "98 10" "69 10"; do python3 phone.py $sz > "$out/_log_phone_${sz// /x}.txt" 2>&1; done
python3 desk.py > "$out/_log_desk.txt" 2>&1
python3 extras.py > "$out/_log_extras.txt" 2>&1
python3 panshots.py > "$out/_log_pan.txt" 2>&1
for sz in "46 18" "98 10" "69 10" "46 33"; do python3 custrun.py $sz >> "$out/_log_cust.txt" 2>&1; done
for sz in "46 33" "46 18" "98 10" "69 10" "48 22" "48 40" "100 18" "109 28"; do python3 walk2run.py many-long $sz >> "$out/_log_walk.txt" 2>&1; done
python3 walk2run.py one-huge 46 33 >> "$out/_log_walk.txt" 2>&1
python3 walk2run.py one-huge 48 30 >> "$out/_log_walk.txt" 2>&1
python3 settings2.py > "$out/_log_settings2.txt" 2>&1
echo DONE > "$out/_log_done.txt"
