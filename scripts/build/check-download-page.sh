#!/usr/bin/env bash
# Downloads through DRAIS's own address and compares with the published files: the Android app in
# full, the start and a middle part (as when resuming) of the Windows installer.
set -euo pipefail
version=$(node -p "require('./package.json').version")
for i in $(seq 1 30); do
  curl -fsS -m 20 "$SITE/api/downloads" -o now.json 2>/dev/null && grep -q "\"version\":\"$version\"" now.json && break
  [ "$i" = 30 ] && { echo "::error::$SITE does not offer version $version yet."; head -c 300 now.json || true; exit 1; }
  sleep 20
done
curl -fsSL "$RELEASES/latest/download/latest.json" -o latest.json
name() { node -p "require('./latest.json').files['$1'].name"; }

curl -fsS "$SITE/download/android" -D headers.txt -o ours.apk
curl -fsSL "$RELEASES/latest/download/$(name android)" -o theirs.apk
cmp ours.apk theirs.apk
grep -i "content-disposition" headers.txt

for range in 0-999999 40000000-40999999; do
  curl -fsS -r "$range" "$SITE/download/windows" -o ours.part
  curl -fsSL -r "$range" "$RELEASES/latest/download/$(name windows)" -o theirs.part
  test "$(stat -c %s ours.part)" = 1000000
  cmp ours.part theirs.part
done
echo "Downloads from $SITE match the published files."
