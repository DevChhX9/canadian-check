/**
 * Origin classification — the actual product logic.
 *
 * Two INDEPENDENT axes. Never merge them:
 *   1. origin tier  — where the food was made (CFIA rules)
 *   2. ownership    — who owns the brand
 * A Cdn-owned brand can sell a product made in China, and vice versa.
 */

/**
 * Ranked best -> worst. Used to pick a winner among conflicting claims.
 * Exported because the API resolves verdicts in SQL (see tierRankCaseSql) and
 * both paths MUST agree — a drift here silently changes verdicts.
 */
export const TIER_RANK = {
  product_of_canada: 5,
  made_in_canada: 4,
  made_in_canada_imported: 3,
  prepared_in_canada: 2,
  foreign: 1,
  unknown: 0,
};

export const TIER_LABEL = {
  product_of_canada: 'Product of Canada',
  made_in_canada: 'Made in Canada',
  made_in_canada_imported: 'Made in Canada (imported ingredients)',
  prepared_in_canada: 'Prepared in Canada',
  foreign: 'Not Canadian',
  unknown: 'Unverified',
};

/** What each tier actually means, shown in the UI. Users deserve the nuance. */
export const TIER_EXPLAINER = {
  product_of_canada: 'At least 98% of ingredients, processing and labour are Canadian.',
  made_in_canada: 'Last substantial transformation happened in Canada, with at least 51% Canadian production cost.',
  made_in_canada_imported: 'Made in Canada, but from significantly imported ingredients.',
  prepared_in_canada: 'Only packaged or assembled in Canada. Ingredients likely imported.',
  foreign: 'Evidence indicates this was made outside Canada.',
  unknown: 'We do not have reliable origin evidence for this product yet.',
};

const CA_PLACE = /\b(canada|canadian|canadien|ontario|quebec|qu[eé]bec|alberta|manitoba|saskatchewan|british columbia|nova scotia|new brunswick|newfoundland|prince edward island|yukon|nunavut|northwest territories)\b/i;

/**
 * Classify from free-text label / origin strings.
 * Returns null when the text says nothing useful — caller keeps 'unknown'
 * rather than guessing. Guessing is how these apps lose credibility.
 */
export function classifyText(raw) {
  if (!raw) return null;
  const s = String(raw).toLowerCase();

  // Order matters: most specific claim first.
  if (/\bproduct of canada\b|\bproduit du canada\b/.test(s)) {
    return { tier: 'product_of_canada', confidence: 0.95, evidence: raw };
  }
  if (/\bmade in canada\b|\bfabriqu[eé] au canada\b/.test(s)) {
    // The CFIA-required qualifier changes the tier.
    const imported = /imported|import[eé]|foreign|[eé]tranger/.test(s);
    return {
      tier: imported ? 'made_in_canada_imported' : 'made_in_canada',
      confidence: 0.9,
      evidence: raw,
    };
  }
  if (/\b(prepared|packaged|packed|bottled|assembled|roasted|distributed)\s+(in|for)\s+canada\b|\bemball[eé] au canada\b/.test(s)) {
    return { tier: 'prepared_in_canada', confidence: 0.75, evidence: raw };
  }
  if (/\b(product of|made in|origin:)\s+(?!canada)([a-z\s]{3,30})/.test(s) && !CA_PLACE.test(s)) {
    return { tier: 'foreign', confidence: 0.7, evidence: raw };
  }
  // No regulated claim phrase found. Bare place names are NOT handled here —
  // what "Canada" means depends entirely on which OFF field it came from, so
  // that decision belongs to classifyPlaceField below.
  return null;
}

/**
 * Field-aware classification. The same string means different things depending
 * on the field it came from:
 *   manufacturing_places: "Canada" -> made HERE
 *   origins:              "Canada" -> INGREDIENTS from here
 * Scoring both as a generic place mention buried the strongest signal OFF has.
 */
export function classifyPlaceField(raw, field) {
  if (!raw) return null;

  // A regulated claim phrase always wins over field inference.
  const explicit = classifyText(raw);
  if (explicit) return { ...explicit, field };

  const s = String(raw).toLowerCase();
  const isCa = CA_PLACE.test(s);
  // Several places listed means ingredients were not sourced from one country.
  const multi = /[,;]/.test(s) || /and|et/.test(s);

  if (field === 'manufacturing_places') {
    return isCa
      ? {
          tier: multi ? 'made_in_canada_imported' : 'made_in_canada',
          confidence: 0.55,
          evidence: `Open Food Facts lists the manufacturing place as "${raw}".`,
          field,
        }
      : {
          tier: 'foreign',
          confidence: 0.5,
          evidence: `Open Food Facts lists the manufacturing place as "${raw}".`,
          field,
        };
  }

  if (field === 'origins') {
    // Ingredient origin. Canadian ingredients alone don't prove Canadian
    // manufacture, so this caps below an explicit "Product of Canada" claim.
    return isCa
      ? {
          tier: multi ? 'made_in_canada_imported' : 'made_in_canada',
          confidence: 0.5,
          evidence: `Open Food Facts lists ingredient origin as "${raw}".`,
          field,
        }
      : {
          tier: 'foreign',
          confidence: 0.45,
          evidence: `Open Food Facts lists ingredient origin as "${raw}".`,
          field,
        };
  }

  return null;
}

/**
 * Build origin claims from one Open Food Facts product record.
 * Each OFF field gets its own confidence — `origins` is a curated claim,
 * `manufacturing_places` is often just a head office address.
 */
export function claimsFromOFF(off) {
  const claims = [];

  // Regulated label claims are the strongest evidence — these phrases are
  // legally defined, not free text.
  const labelText = (off.labels_tags || []).join(' ').replace(/en:/g, ' ').replace(/-/g, ' ');
  const label = classifyText(labelText);
  if (label) claims.push({ ...label, field: 'labels_tags' });

  // Field-aware: "Canada" means something different in each of these.
  const mfg = classifyPlaceField(off.manufacturing_places, 'manufacturing_places');
  if (mfg) claims.push(mfg);

  const origin = classifyPlaceField(off.origins || off.origin_en || off.origin, 'origins');
  if (origin) claims.push(origin);

  return claims;
}

/**
 * GS1 prefix. THIS IS AN OWNERSHIP SIGNAL, NOT AN ORIGIN SIGNAL.
 * 754/755 means the company registered its barcode with GS1 Canada. Loblaws
 * puts Canadian prefixes on goods manufactured overseas. Never let this reach
 * the origin tier — it is the single most common bug in "buy Canadian" apps.
 */
export function ownershipFromGtin(gtin) {
  if (!gtin) return { ownership: 'unknown', confidence: 0 };
  const p = String(gtin).replace(/\D/g, '').padStart(14, '0').slice(1, 4);
  const n = Number(p);
  if (n >= 754 && n <= 755) {
    return {
      ownership: 'canadian',
      confidence: 0.5,
      evidence: `GS1 prefix ${p} — barcode registered with GS1 Canada. Indicates a Canadian-registered company, NOT Canadian manufacture.`,
    };
  }
  return { ownership: 'unknown', confidence: 0 };
}

/**
 * Collapse many claims into one verdict.
 * Picks the highest-ranked tier that clears the confidence floor, so a single
 * junk low-confidence claim can't outrank solid evidence.
 */
/**
 * Minimum confidence a claim needs to influence a verdict. Shared by the
 * resolver, the SQL query, and the ingest writer so no layer stores or trusts
 * a claim another layer would discard.
 */
export const CLAIM_FLOOR = 0.3;

/**
 * Postgres CASE expression mirroring TIER_RANK, so the database can pick the
 * winning claim and filter on it BEFORE applying LIMIT. Resolving verdicts in
 * JS after the limit returns the wrong rows entirely.
 * Keys come from our own constant, never user input — safe to interpolate.
 */
export function tierRankCaseSql(column) {
  const whens = Object.entries(TIER_RANK)
    .map(([tier, rank]) => `WHEN '${tier}' THEN ${rank}`)
    .join(' ');
  return `CASE ${column} ${whens} ELSE 0 END`;
}

/** Tiers that count as "buy Canadian", highest-ranked first. */
export const CANADIAN_TIERS = Object.entries(TIER_RANK)
  .filter(([, rank]) => rank >= TIER_RANK.made_in_canada_imported)
  .map(([tier]) => tier);

export function resolveVerdict(claims, floor = CLAIM_FLOOR) {
  const usable = (claims || []).filter((c) => c.confidence >= floor);
  if (!usable.length) return { tier: 'unknown', confidence: 0, evidence: null };

  return usable.reduce((best, c) => {
    const better = TIER_RANK[c.tier] > TIER_RANK[best.tier]
      || (TIER_RANK[c.tier] === TIER_RANK[best.tier] && c.confidence > best.confidence);
    return better ? c : best;
  });
}

/** Is this "buy Canadian" worthy? Deliberately excludes prepared_in_canada. */
export function isCanadian(tier) {
  return TIER_RANK[tier] >= TIER_RANK.made_in_canada_imported;
}
