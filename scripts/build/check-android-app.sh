#!/usr/bin/env bash
# Installs the built app on the connected (emulated) phone, opens it and keeps pictures.
set -euo pipefail
mkdir -p shots
adb install apk/*.apk
adb logcat -c
adb shell am start -W -n ug.drais.mobile/.MainActivity
sleep 40
adb exec-out screencap -p > shots/online.png
adb logcat -d > shots/log.txt
if grep -q "FATAL EXCEPTION" shots/log.txt; then grep -A20 "FATAL EXCEPTION" shots/log.txt; exit 1; fi
adb shell pidof ug.drais.mobile

# Without internet the app says so instead of showing a browser error.
adb shell am force-stop ug.drais.mobile
adb shell svc wifi disable; adb shell svc data disable
sleep 5
adb shell am start -W -n ug.drais.mobile/.MainActivity
sleep 25
adb exec-out screencap -p > shots/offline.png
