export const STOP_WORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'of', 'in', 'on', 'at', 'to', 'for', 'with',
  'is', 'it', 'by', '&',
]);

// GTIN-8/12/13/14 → canonical zero-padded 14-digit string, so padded and
// unpadded variants of the same number group as one identity. Only the
// four GS1 retail lengths are GTINs: 9/10/11-digit codes are retailer-
// internal numbers that can carry a valid mod-10 digit, so they return
// null and fall to fuzzy candidacy — never auto-confirm a pair (#225).
// A bad GS1 mod-10 check digit also returns null: one corrupted digit in
// a retailer feed must not confirm either.
export function normalizeGTIN(gtin) {
  if (gtin == null) return null;
  const cleaned = String(gtin).replace(/\s+/g, '');
  if (!/^\d+$/.test(cleaned)) return null;
  const { length } = cleaned;
  if (length !== 8 && length !== 12 && length !== 13 && length !== 14) return null;
  let sum = 0;
  for (let i = cleaned.length - 2, weight = 3; i >= 0; i -= 1, weight = 4 - weight) {
    sum += Number(cleaned[i]) * weight;
  }
  if ((10 - (sum % 10)) % 10 !== Number(cleaned[cleaned.length - 1])) return null;
  return cleaned.padStart(14, '0');
}

export function normalizeBrand(brand) {
  if (!brand) return null;
  return brand.toLowerCase().trim().replace(/\s+/g, ' ');
}

export function normalizeName(name) {
  if (!name) return null;
  return name.toLowerCase().trim().replace(/\s+/g, ' ');
}

const NAME_PUNCTUATION_RE = /[^\w\s']/g;
const WHITESPACE_RE = /\s+/;

export function tokenizeName(name) {
  if (!name) return [];
  const normalized = normalizeName(name);
  if (!normalized) return [];
  const parts = normalized.replace(NAME_PUNCTUATION_RE, ' ').split(WHITESPACE_RE);
  const tokens = [];
  for (let i = 0; i < parts.length; i++) {
    const t = parts[i];
    if (t.length > 1 && !STOP_WORDS.has(t)) tokens.push(t);
  }
  return tokens;
}
