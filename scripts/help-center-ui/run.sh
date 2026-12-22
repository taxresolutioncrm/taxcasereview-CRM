#!/usr/bin/env bash
# Sandbox UI test for the Help Center (EN/ES, light/dark, desktop/mobile). No login, no network, no database.
set -e
cd "$(dirname "$0")/../.."
cp scripts/help-center-ui/harness-help.html scripts/help-center-ui/harness-help.jsx .
trap 'rm -f harness-help.html harness-help.jsx; pkill -f "vite --port 5199" || true' EXIT
(npx vite --port 5199 --strictPort >/tmp/vite-help.log 2>&1 &)
sleep 4
python3 -I scripts/help-center-ui/help_center_ui_test.py
