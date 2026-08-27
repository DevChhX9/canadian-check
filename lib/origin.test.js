/**
 * Tests for the origin classifier, which is the part of this app that can be
 * wrong in ways nobody notices. A verdict that is quietly too generous looks
 * exactly like a verdict that is right.
 *
 *   npm test
 *
 * Several cases below are regressions for bugs that actually shipped; those are
 * marked so nobody "simplifies" the behaviour back into the bug.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  classifyText,
  classifyPlaceField,
  claimsFromOFF,
  resolveVerdict,
  isCanadian,
  ownershipFromGtin,
  explainConfidence,
  tierRankCaseSql,
  TIER_RANK,
  TIER_LABEL,
  CLAIM_FLOOR,
  CANADIAN_TIERS,
} from './origin.js';

describe('classifyText: regulated label phrases', () => {
  test('recognises Product of Canada, the strongest claim', () => {
    const r = classifyText('Product of Canada');
    assert.equal(r.tier, 'product_of_canada');
    assert.ok(r.confidence >= 0.9);
  });

  test('recognises the French forms', () => {
    assert.equal(classifyText('Produit du Canada').tier, 'product_of_canada');
    assert.equal(classifyText('Fabriqué au Canada').tier, 'made_in_canada');
  });

  test('the imported-ingredients qualifier changes the tier', () => {
    // CFIA requires the qualifier, and it means something materially different
    // from a bare "Made in Canada", so it must not collapse into it.
    assert.equal(
      classifyText('Made in Canada from imported and domestic ingredients').tier,
      'made_in_canada_imported',
    );
    assert.equal(classifyText('Made in Canada').tier, 'made_in_canada');
  });

  test('packaging language is not manufacturing language', () => {
    assert.equal(classifyText('Prepared in Canada').tier, 'prepared_in_canada');
    assert.equal(classifyText('Packaged in Canada for Loblaws').tier, 'prepared_in_canada');
  });

  test('a foreign origin claim is detected', () => {
    assert.equal(classifyText('Product of Mexico').tier, 'foreign');
  });

  test('returns null rather than guessing when there is no claim', () => {
    assert.equal(classifyText(''), null);
    assert.equal(classifyText(null), null);
    assert.equal(classifyText('Organic gluten free'), null);
  });

  test('REGRESSION: a bare place name is not treated as a claim', () => {
    // Previously "Ontario" alone scored prepared_in_canada at 0.35. Field
    // context decides what a bare place means; classifyText must not.
    assert.equal(classifyText('Ontario'), null);
    assert.equal(classifyText('Canada'), null);
  });
});

describe('classifyPlaceField: the same word means different things per field', () => {
  test('manufacturing_places outranks origins, because made-here beats grown-here', () => {
    const mfg = classifyPlaceField('Canada', 'manufacturing_places');
    const ing = classifyPlaceField('Canada', 'origins');
    assert.equal(mfg.tier, 'made_in_canada');
    assert.equal(ing.tier, 'made_in_canada');
    assert.ok(mfg.confidence > ing.confidence);
  });

  test('REGRESSION: inferred claims clear the resolve floor', () => {
    // These once scored 0.21 against a 0.30 floor, so 40% of all claims were
    // stored but could never affect a verdict.
    for (const field of ['manufacturing_places', 'origins']) {
      const r = classifyPlaceField('Canada', field);
      assert.ok(
        r.confidence >= CLAIM_FLOOR,
        `${field} scored ${r.confidence}, below the ${CLAIM_FLOOR} floor`,
      );
    }
  });

  test('several places listed implies imported ingredients', () => {
    assert.equal(
      classifyPlaceField('Canada, France', 'manufacturing_places').tier,
      'made_in_canada_imported',
    );
  });

  test('a non-Canadian place yields a foreign verdict', () => {
    assert.equal(classifyPlaceField('Italy', 'manufacturing_places').tier, 'foreign');
    assert.equal(classifyPlaceField('United States', 'origins').tier, 'foreign');
  });

  test('provinces count as Canada', () => {
    for (const place of ['Québec', 'Ontario', 'British Columbia', 'Nova Scotia']) {
      assert.equal(
        classifyPlaceField(place, 'manufacturing_places').tier,
        'made_in_canada',
        `${place} was not recognised as Canadian`,
      );
    }
  });

  test('an explicit claim inside the field beats field inference', () => {
    const r = classifyPlaceField('Product of Canada', 'manufacturing_places');
    assert.equal(r.tier, 'product_of_canada');
    assert.ok(r.confidence >= 0.9);
  });
});

describe('claimsFromOFF', () => {
  test('reads label, manufacturing place and ingredient origin', () => {
    const claims = claimsFromOFF({
      labels_tags: ['en:product-of-canada'],
      manufacturing_places: 'Canada',
      origins: 'Canada',
    });
    assert.ok(claims.length >= 2);
    assert.equal(resolveVerdict(claims).tier, 'product_of_canada');
  });

  test('an empty record produces no claims', () => {
    assert.deepEqual(claimsFromOFF({}), []);
  });
});

describe('resolveVerdict', () => {
  test('the best-ranked claim wins, not merely the most confident', () => {
    const v = resolveVerdict([
      { tier: 'prepared_in_canada', confidence: 0.75 },
      { tier: 'product_of_canada', confidence: 0.6 },
    ]);
    assert.equal(v.tier, 'product_of_canada');
  });

  test('claims below the floor cannot win', () => {
    const v = resolveVerdict([{ tier: 'product_of_canada', confidence: 0.1 }]);
    assert.equal(v.tier, 'unknown');
  });

  test('no claims means unknown, never foreign', () => {
    // Absence of evidence is not evidence of foreign manufacture.
    assert.equal(resolveVerdict([]).tier, 'unknown');
    assert.equal(resolveVerdict(undefined).tier, 'unknown');
  });
});

describe('isCanadian', () => {
  test('REGRESSION: packaged-here does not count as Canadian', () => {
    // The entire point of the app. Collapsing this into a boolean is the bug
    // every competing "buy Canadian" tool ships.
    assert.equal(isCanadian('prepared_in_canada'), false);
    assert.equal(isCanadian('product_of_canada'), true);
    assert.equal(isCanadian('made_in_canada'), true);
    assert.equal(isCanadian('made_in_canada_imported'), true);
    assert.equal(isCanadian('foreign'), false);
    assert.equal(isCanadian('unknown'), false);
  });

  test('CANADIAN_TIERS agrees with isCanadian', () => {
    for (const tier of Object.keys(TIER_RANK)) {
      assert.equal(
        CANADIAN_TIERS.includes(tier),
        isCanadian(tier),
        `${tier} disagrees between CANADIAN_TIERS and isCanadian`,
      );
    }
  });
});

describe('ownershipFromGtin', () => {
  test('REGRESSION: a GS1 Canada prefix is ownership, never origin', () => {
    // 754/755 means the company registered its barcode with GS1 Canada. It says
    // nothing about where the product was made, and letting it reach the origin
    // axis is the most common bug in this category of app.
    const r = ownershipFromGtin('07541234567890');
    assert.equal(r.ownership, 'canadian');
    assert.equal(r.tier, undefined, 'GS1 prefix must not carry an origin tier');
    assert.match(r.evidence, /NOT Canadian manufacture/i);
  });

  test('the 000-139 US/Canada block is not a Canadian signal', () => {
    // In practice almost every Canadian grocery product sits in this block, so
    // treating it as Canadian would flag most of the dataset wrongly.
    assert.equal(ownershipFromGtin('00069123456789').ownership, 'unknown');
    assert.equal(ownershipFromGtin('00612345678901').ownership, 'unknown');
  });

  test('handles junk input without throwing', () => {
    assert.equal(ownershipFromGtin('').ownership, 'unknown');
    assert.equal(ownershipFromGtin(null).ownership, 'unknown');
  });
});

describe('explainConfidence', () => {
  test('a regulated claim is described as such', () => {
    const e = explainConfidence({
      tier: 'made_in_canada',
      confidence: 0.9,
      evidence: 'Made in Canada',
    });
    assert.equal(e.basis, 'Regulated label claim');
    assert.equal(e.strength, 'strong');
    assert.ok(e.limit, 'should explain why it is not higher');
  });

  test('REGRESSION: a foreign verdict is not called a regulated Canadian claim', () => {
    // This once rendered: the label carries the phrase "Not Canadian", which is
    // legally defined under CFIA rules. No such phrase exists; that string is
    // our own display label.
    const e = explainConfidence({
      tier: 'foreign',
      confidence: 0.7,
      evidence: 'made in france',
    });
    assert.notEqual(e.basis, 'Regulated label claim');
    assert.doesNotMatch(e.why, /regulated/i);
    assert.doesNotMatch(e.why, new RegExp(TIER_LABEL.foreign, 'i'));
  });

  test('inferred claims name the field they came from', () => {
    const mfg = explainConfidence({
      tier: 'made_in_canada',
      confidence: 0.55,
      evidence: 'Open Food Facts lists the manufacturing place as "Canada".',
    });
    assert.match(mfg.basis, /manufacturing-place/i);
    assert.match(mfg.limit, /55%/);

    const ing = explainConfidence({
      tier: 'made_in_canada',
      confidence: 0.5,
      evidence: 'Open Food Facts lists ingredient origin as "Canada".',
    });
    assert.match(ing.basis, /ingredient-origin/i);
  });

  test('unknown is explained as missing evidence, not as foreign', () => {
    const e = explainConfidence({});
    assert.equal(e.percent, 0);
    assert.equal(e.strength, 'none');
    assert.match(e.why, /not a claim that the product is foreign/i);
  });
});

describe('tierRankCaseSql', () => {
  test('covers every tier, so SQL and JS cannot disagree', () => {
    // The API resolves verdicts in SQL. A tier missing from the CASE would
    // silently rank as 0 and change verdicts for that tier only.
    const sqlText = tierRankCaseSql('o.tier');
    for (const [tier, rank] of Object.entries(TIER_RANK)) {
      assert.ok(
        sqlText.includes(`WHEN '${tier}' THEN ${rank}`),
        `${tier} missing from the rank CASE`,
      );
    }
  });

  test('interpolates the column it is given', () => {
    assert.ok(tierRankCaseSql('x.tier').startsWith('CASE x.tier '));
  });
});
