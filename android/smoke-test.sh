#!/usr/bin/env bash
# Run only on the disposable emulator started by the Android workflow.
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true ]]
export ANDROID_SERIAL=emulator-5554
[[ "$(adb shell getprop ro.kernel.qemu | tr -d '\r')" == 1 ]]

out="$RUNNER_TEMP/android-checks"
mkdir -p "$out"
adb install -t android/app/build/outputs/apk/debug/app-debug.apk
adb install -t android/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
adb shell am instrument -w -e expectedServer "$CAPACITOR_SERVER_URL" \
  com.worshiptogether.app.test/androidx.test.runner.AndroidJUnitRunner | tee "$out/instrumentation.txt"
grep -Eq 'OK \([1-9][0-9]* tests?\)' "$out/instrumentation.txt"

wait_for_text() {
  for _ in {1..15}; do
    if timeout 12 adb shell uiautomator dump /sdcard/worship-qa.xml >/dev/null &&
       adb exec-out cat /sdcard/worship-qa.xml > "$RUNNER_TEMP/ui.xml" &&
       grep -Fq "$1" "$RUNNER_TEMP/ui.xml"; then
      return 0
    fi
    sleep 1
  done
  adb exec-out screencap -p > "$out/failure.png"
  echo "Missing Android UI: $1" >&2
  exit 1
}

tap_text() {
  local x y
  read -r x y < <(python3 - "$RUNNER_TEMP/ui.xml" "$1" <<'PY'
import re, sys, xml.etree.ElementTree as xml
button = next(n for n in xml.parse(sys.argv[1]).iter('node') if n.get('text') == sys.argv[2])
left, top, right, bottom = map(int, re.findall(r'\d+', button.get('bounds')))
assert left < right and top < bottom
print((left + right) // 2, (top + bottom) // 2)
PY
)
  adb shell input tap "$x" "$y"
}

# The localhost port is unavailable until adb reverse connects it to Next.js.
adb shell am start -W -n com.worshiptogether.app/.MainActivity
wait_for_text '다시 연결'
adb exec-out screencap -p > "$out/retry.png"
adb reverse tcp:4000 tcp:4000
tap_text '다시 연결'
wait_for_text '처음 오셨나요?'
grep -Fq '오늘 | Worship Together' "$RUNNER_TEMP/ui.xml"
adb exec-out screencap -p > "$out/home.png"

# Prove that the hydrated WebView handles native back without leaving the app.
wait_for_text '더보기 메뉴 열기'
tap_text '더보기 메뉴 열기'
wait_for_text 'class="android.app.Dialog"'
adb shell input keyevent KEYCODE_BACK
wait_for_text '더보기 메뉴 열기'
grep -Fq '오늘 | Worship Together' "$RUNNER_TEMP/ui.xml"
