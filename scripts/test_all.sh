#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
echo "== Python (phases 08 et 09) =="
for d in tests/phase8 tests/phase9; do PYTHONPATH=src python3 -m unittest discover -s "$d"; done
echo "== Node (phase 10) =="
node --test --test-force-exit tests/phase10/*.test.mjs
echo "== Node (Worker Cloudflare, upstreams simulés) =="
node --test --test-force-exit tests/worker/*.test.mjs
echo "== Node (génération payante fal.ai, Supabase simulé) =="
node --experimental-strip-types --no-warnings --test --test-force-exit tests/gen-paid/*.test.mjs
echo "== Node (agents : fonction agent-tick) =="
node --experimental-strip-types --no-warnings --test --test-force-exit tests/agent-tick/*.test.mjs
echo "== Node (crédits : fonction credits, MAYA-PAY simulé) =="
node --experimental-strip-types --no-warnings --test --test-force-exit tests/credits/*.test.mjs
echo "TOUS LES TESTS AUTOMATIQUES SONT PASSÉS"
