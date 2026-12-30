#!/usr/bin/env bash
# Starts the packaged desktop app and waits for its sign-in page.
set -uo pipefail
if [ -x dist/win-unpacked/DRAIS.exe ]; then
  dist/win-unpacked/DRAIS.exe &
else
  app=$(find dist/linux-unpacked -maxdepth 1 -type f -perm -u+x -size +50M | head -1)
  echo "Starting $app"
  xvfb-run -a "$app" --no-sandbox &
fi
for i in $(seq 1 60); do
  if curl -fsS -m 5 http://127.0.0.1:3210/login -o login.html && grep -qi drais login.html; then
    echo "The sign-in page opened after about $((i * 2)) seconds."; exit 0
  fi
  sleep 2
done
echo "::error::DRAIS did not open its sign-in page."
cat "${APPDATA:-$HOME/.config}"/*/drais.log 2>/dev/null | tail -40
exit 1
