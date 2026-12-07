#!/usr/bin/env bash
# Regenerates mobile/.env from the running local Supabase and the Mac's LAN address.
set -euo pipefail
cd "$(dirname "$0")/.."

STATUS="$(cd .. && supabase status -o env)"
get() { printf '%s\n' "$STATUS" | sed -n "s/^$1=\"\{0,1\}\([^\"]*\)\"\{0,1\}$/\1/p" | head -1; }

API_URL="$(get API_URL)"
ANON_KEY="$(get ANON_KEY)"
[ -n "$API_URL" ] && [ -n "$ANON_KEY" ] || { echo "supabase status gave no API_URL/ANON_KEY (is supabase running?)" >&2; exit 1; }

LAN_IP="${LAN_IP:-$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || true)}"
[ -n "$LAN_IP" ] || { echo "Could not detect LAN IP; set LAN_IP=..." >&2; exit 1; }

URL="$(printf '%s' "$API_URL" | sed -E "s#//(127\.0\.0\.1|localhost)#//$LAN_IP#")"
{
  echo "EXPO_PUBLIC_SUPABASE_URL=$URL"
  echo "EXPO_PUBLIC_SUPABASE_ANON_KEY=$ANON_KEY"
  echo "EXPO_PUBLIC_LINK_BASE=exp://$LAN_IP:8081/--"
  # the local portal (npm run web:dev) serves /privacy; override with PORTAL_URL=...
  echo "EXPO_PUBLIC_PORTAL_URL=${PORTAL_URL:-http://$LAN_IP:5173}"
} > .env
echo "Wrote mobile/.env (EXPO_PUBLIC_SUPABASE_URL=$URL)"
