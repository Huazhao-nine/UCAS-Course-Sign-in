#!/usr/bin/env bash
set -euo pipefail

APP_DIR="/www/wwwroot/ucas-course-sign-in"
TOKEN_FILE="${APP_DIR}/.data/timer.token"
BASE_URL="http://127.0.0.1:3001"

if [[ ! -f "${TOKEN_FILE}" ]]; then
  echo "Auto-sign not initialized yet (missing ${TOKEN_FILE}), skipping."
  exit 0
fi

TIMER_TOKEN="$(tr -d '[:space:]' < "${TOKEN_FILE}")"
if [[ -z "${TIMER_TOKEN}" ]]; then
  echo "Empty timer token in ${TOKEN_FILE}, skipping."
  exit 0
fi

curl --fail --silent --show-error \
  --retry 2 --retry-connrefused --retry-delay 2 --max-time 45 \
  -X POST "${BASE_URL}/api/auto-sign/run" \
  -H "Authorization: Bearer ${TIMER_TOKEN}" \
  -H "Content-Type: application/json" \
  -d '{"trigger":"timer"}'
echo
