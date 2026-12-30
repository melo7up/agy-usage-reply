import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { atomicWriteJson } from './atomic-fs.mjs';
import { DEFAULT_RANGE, RANGE_PRESETS } from './dashboard.mjs';

export const CURRENCIES = Object.freeze(['USD', 'CNY']);
export const TOKEN_UNITS = Object.freeze(['compact', 'zh']);
export const PRICING_MODES = Object.freeze(['standard', 'promo']);

export const DEFAULT_PREFERENCES = Object.freeze({
  range: DEFAULT_RANGE,
  currency: 'USD',
  tokenUnit: 'compact',
  pricingMode: 'standard'
});

const isValid = (key, value) => {
  if (key === 'range') return RANGE_PRESETS.includes(value);
  if (key === 'currency') return CURRENCIES.includes(value);
  if (key === 'tokenUnit') return TOKEN_UNITS.includes(value);
  if (key === 'pricingMode') return PRICING_MODES.includes(value);
  return false;
};

export function normalizePreferences(raw = {}) {
  const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  return {
    range: isValid('range', input.range) ? input.range : DEFAULT_PREFERENCES.range,
    currency: isValid('currency', input.currency) ? input.currency : DEFAULT_PREFERENCES.currency,
    tokenUnit: isValid('tokenUnit', input.tokenUnit) ? input.tokenUnit : DEFAULT_PREFERENCES.tokenUnit,
    pricingMode: isValid('pricingMode', input.pricingMode) ? input.pricingMode : DEFAULT_PREFERENCES.pricingMode
  };
}

export function createPreferencesStore(directory) {
  const filePath = join(directory, 'preferences.json');
  return {
    get() {
      try {
        if (!existsSync(filePath)) return normalizePreferences();
        return normalizePreferences(JSON.parse(readFileSync(filePath, 'utf8')));
      } catch {
        return normalizePreferences();
      }
    },
    set(patch = {}) {
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
        return this.get();
      }
      const next = { ...this.get() };
      let changed = false;
      for (const [key, value] of Object.entries(patch)) {
        if (isValid(key, value) && next[key] !== value) {
          next[key] = value;
          changed = true;
        }
      }
      if (changed || !existsSync(filePath)) {
        atomicWriteJson(filePath, next);
      }
      return next;
    }
  };
}
