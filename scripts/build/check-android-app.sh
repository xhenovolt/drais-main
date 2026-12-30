#!/usr/bin/env bash
# Installs the built app on the connected (emulated) phone and reads what the screen says:
# the sign-in page with internet, a clear message without it. Pictures are kept in shots/.
set -euo pipefail
mkdir -p shots

# Waits until the screen shows the given words, up to two minutes.
sees() {
  local want="$1" name="$2" text=""
  for _ in $(seq 1 24); do
    sleep 5
    adb shell uiautomator dump /sdcard/screen.xml >/dev/null 2>&1 || continue
    text=$(adb shell cat /sdcard/screen.xml | grep -oE '(text|content-desc)="[^"]+"' | cut -d'"' -f2 | tr '\n' '|' || true)
    if grep -qiE "$want" <<<"$text"; then
      adb exec-out screencap -p > "shots/$name.png"
      echo "$name: ${text:0:400}"
      return 0
    fi
  done
  adb exec-out screencap -p > "shots/$name.png"
  adb logcat -d > shots/log.txt
  echo "::error::$name: the screen never showed \"$want\". It shows: ${text:0:400}"
  grep -A20 "FATAL EXCEPTION" shots/log.txt || true
  return 1
}

adb install apk/*.apk
adb shell am start -W -n ug.drais.mobile/.MainActivity
sees 'password|sign in|log in' online

adb shell am force-stop ug.drais.mobile
adb shell svc wifi disable; adb shell svc data disable
sleep 5
adb shell am start -W -n ug.drais.mobile/.MainActivity
sees 'try again' offline
