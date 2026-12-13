#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname -- "$0")/.."

session="passkey-test-$$"
playwright-cli -s="$session" open --browser=chrome --headed http://localhost:5173/
trap 'playwright-cli -s="$session" close' EXIT

playwright-cli -s="$session" --raw run-code --filename=scripts/passkey-cli/setup.js
playwright-cli -s="$session" --raw run-code --filename=scripts/passkey-cli/register.js
playwright-cli -s="$session" --raw run-code --filename=scripts/passkey-cli/login.js
playwright-cli -s="$session" --raw run-code --filename=scripts/passkey-cli/delete.js
