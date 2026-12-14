#!/bin/bash
# One-time 10-minute sign-in link key for the test account «Ультра» (client 10), for real browser tests.
cd "$(dirname "$0")/.." || exit 1
K=$(python3 -c "import secrets;print(secrets.token_hex(16))"); EXP=$(python3 -c "import time;print(int(time.time()*1000)+600000)")
npx wrangler d1 execute vaxo-leads --remote --command "INSERT INTO settings (key, value) VALUES ('test_login_$K', '{\"kind\":\"client\",\"id\":10,\"exp\":$EXP,\"lang\":\"ru\"}')" >/dev/null 2>&1 && echo "$K"
