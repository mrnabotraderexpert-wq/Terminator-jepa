#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
echo "== Python (phases 08 et 09) =="
for d in tests/phase8 tests/phase9; do PYTHONPATH=src python3 -m unittest discover -s "$d"; done
echo "== Python (worker GPU gratuit : Kaggle / Colab) =="
PYTHONPATH=gpu-worker python3 -m unittest discover -s tests/gpu
echo "== Node (phase 10) =="
node --test tests/phase10/*.test.mjs
echo "== Node (Worker Cloudflare, upstreams simulés) =="
node --test tests/worker/*.test.mjs
echo "== Node (GPU payant : fonction gen-paid, Supabase et fal simulés) =="
node --experimental-strip-types --no-warnings --test tests/gen-paid/*.test.mjs
echo "== Node (agents : fonction agent-tick) =="
node --experimental-strip-types --no-warnings --test tests/agent-tick/*.test.mjs
echo "== Node (crédits : fonction credits, MAYA-PAY simulé) =="
node --experimental-strip-types --no-warnings --test tests/credits/*.test.mjs
echo "TOUS LES TESTS AUTOMATIQUES SONT PASSÉS"
