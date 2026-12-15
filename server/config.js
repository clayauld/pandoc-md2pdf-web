const DEFAULT_HISTORY_TTL_MS = 3600 * 1000; // 1 hour

const TTL_UNIT_MULTIPLIERS = {
  m: 60 * 1000,
  h: 3600 * 1000,
  d: 24 * 3600 * 1000,
  w: 7 * 24 * 3600 * 1000,
  M: 30 * 24 * 3600 * 1000, // Approx. 30 days
};

/**
 * Trim surrounding whitespace and strip one matching pair of outer quotes.
 * @param {unknown} val
 * @returns {string}
 */
function stripQuotes(val) {
  const trimmed = String(val).trim();
  const match = trimmed.match(/^(['"])(.*)\1$/);
  return match ? match[2].trim() : trimmed;
}

/**
 * Parse a HISTORY_TTL value (e.g., "30m", "24h", "7d", "4w", "3M", or "0") into milliseconds.
 * Unit "m" (minutes) and "M" (months) are case-sensitive.
 * @param {string | undefined | null} ttl
 * @returns {number}
 */
function parseTtl(ttl) {
  if (ttl === undefined || ttl === null) {
    return DEFAULT_HISTORY_TTL_MS;
  }

  const cleaned = stripQuotes(ttl);
  if (!cleaned) {
    return DEFAULT_HISTORY_TTL_MS;
  }

  if (cleaned === '0') {
    return 0;
  }

  const match = cleaned.match(/^(\d+)([mMhHdDwW])$/);
  if (!match) {
    console.warn(`[config] Invalid HISTORY_TTL "${ttl}", falling back to default (1h)`);
    return DEFAULT_HISTORY_TTL_MS;
  }

  const value = Number.parseInt(match[1], 10);
  if (value === 0) {
    return 0;
  }

  const unit = match[2] === 'M' ? 'M' : match[2].toLowerCase();
  return value * TTL_UNIT_MULTIPLIERS[unit];
}

/**
 * Parse a TRUST_PROXY environment value into a valid Express "trust proxy" setting.
 * Numeric hop counts are returned as numbers so proxy-addr does not treat them as IP addresses.
 * @param {string | undefined | null} val
 * @returns {boolean | number | string}
 */
function parseTrustProxy(val) {
  if (val === undefined || val === null) {
    return false;
  }

  const cleaned = stripQuotes(val);
  if (!cleaned) {
    return false;
  }

  const lower = cleaned.toLowerCase();
  if (lower === 'false' || lower === '0') {
    return false;
  }

  if (lower === 'true') {
    console.warn('[config] TRUST_PROXY=true trusts all proxies and triggers express-rate-limit ERR_ERL_PERMISSIVE_TRUST_PROXY; prefer a hop count (e.g., 1) or trusted subnet.');
    return true;
  }

  if (/^\d+$/.test(cleaned)) {
    return Number.parseInt(cleaned, 10);
  }

  return cleaned;
}

module.exports = {
  DEFAULT_HISTORY_TTL_MS,
  parseTtl,
  parseTrustProxy,
};
