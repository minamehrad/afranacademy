#!/usr/bin/env bash
# اجرای همهٔ تست‌ها. واحد: فقط Node؛ مرورگری: به playwright و یک Chromium نیاز دارد.
#   NODE_PATH=<مسیر node_modules حاوی playwright> CHROME_BIN=<مسیر chrome-headless-shell> bash tests/run-all.sh
set -e
cd "$(dirname "$0")/.."
echo "== واحد (موتور مالی + هستهٔ همگام‌سازی) =="; node --test tests/finance.test.js tests/sync.test.js
if [ -n "$CHROME_BIN" ]; then
  echo "== مرورگر: دودآزمون برنامه =="; node tests/e2e/smoke.js
  echo "== مرورگر: مسیر ابری و پورتال =="; node tests/e2e/cloud.js
  echo "== رگرسیون: موتور قدیمی در برابر جدید روی همان داده =="; node tests/e2e/regression.js
else echo "(CHROME_BIN تنظیم نشده؛ تست‌های مرورگری رد شدند)"; fi
