import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decimal, pricingPatch, renameModel } from '../../ui/admin.js';

const sql = readFileSync(new URL('../../supabase/migrations/20261221000000_ai_catalog.sql', import.meta.url), 'utf8');

test('catalogue : tables, tarifs vérifiés et règles de marge', () => {
  for (const t of ['ai_providers', 'ai_models', 'ai_model_pricing', 'ai_pricing_config', 'generation_costs']) assert.match(sql, new RegExp(`create table if not exists public\\.${t}`));
  assert.match(sql, /'fal-ai\/ace-step'[\s\S]*0\.0002/);
  assert.match(sql, /'fal-ai\/wan\/v2\.2-5b\/text-to-video'[\s\S]*0\.15/);
  assert.match(sql, /margin_too_low/);
  assert.match(sql, /model_off/);
  assert.match(sql, /revoke all on function public\.ai_quote/);
  assert.doesNotMatch(sql, /usd_to_fcfa\s*=\s*\d/);
});

test('catalogue : les fonctions admin vérifient le droit administrateur', () => {
  for (const f of ['admin_catalog', 'admin_model_set', 'admin_price_set', 'admin_pricing_config_set']) {
    const body = sql.slice(sql.indexOf(`function public.${f}`));
    assert.match(body.slice(0, 600), /is_admin\(\)/, f);
  }
});

test('catalogue : validations du formulaire', () => {
  assert.equal(decimal('0,15', { min: 0.000001, max: 1000 }), 0.15);
  assert.equal(decimal('', { nullable: true }), null);
  assert.throws(() => decimal('abc'));
  assert.throws(() => decimal('-1', { min: 0 }));
  assert.deepEqual(pricingPatch({ usd: '', credit: '', margin: '', minMargin: '' }), { usd_to_fcfa: null, fcfa_per_credit: null, margin_pct: null, min_margin_pct: null });
  assert.throws(() => pricingPatch({ usd: '600', credit: '50', margin: '10', minMargin: '20' }), /inférieure/);
  assert.equal(pricingPatch({ usd: '600', credit: '50', margin: '40', minMargin: '20' }).margin_pct, 40);
});

test('catalogue : nom affiché aux utilisateurs', () => {
  assert.match(sql, /add column if not exists public_name/);
  assert.match(sql, /function public\.admin_model_rename[\s\S]{0,400}is_admin\(\)/);
  assert.throws(() => renameModel('x', ''), /invalide/);
  assert.throws(() => renameModel('x', 'a'.repeat(41)), /invalide/);
});
