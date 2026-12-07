#!/usr/bin/env bash
# Writes web/.env.local from the running local Supabase.
set -euo pipefail
cd "$(dirname "$0")/.."

STATUS="$(cd .. && supabase status -o env)"
get() { printf '%s\n' "$STATUS" | sed -n "s/^$1=\"\{0,1\}\([^\"]*\)\"\{0,1\}$/\1/p" | head -1; }

API_URL="$(get API_URL)"
ANON_KEY="$(get ANON_KEY)"
[ -n "$API_URL" ] && [ -n "$ANON_KEY" ] || { echo "supabase status gave no API_URL/ANON_KEY (is supabase running?)" >&2; exit 1; }

printf 'VITE_SUPABASE_URL=%s\nVITE_SUPABASE_ANON_KEY=%s\n' "$API_URL" "$ANON_KEY" > .env.local
echo "Wrote web/.env.local (VITE_SUPABASE_URL=$API_URL)"
