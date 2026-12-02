/* One product page per compound; each SKU (one amount per vial) is an option on it.
   A SKU's family slug is its graph slug without the trailing amount: tirzepatide-20mg -> tirzepatide.
   Plain JS so astro.config.mjs can build the old-URL redirects from the same rule. */

/** @param {string} slug */
export function familySlug(slug) {
  return slug.replace(/-\d+(?:\.\d+)?(?:mg|ml)$/, '');
}

/** URL value for an amount option: 20mg, 10ml. @param {{ size_mg?: number | null, size_ml?: number | null }} p */
export function amountParam(p) {
  if (p.size_mg) return `${p.size_mg}mg`;
  if (p.size_ml) return `${p.size_ml}ml`;
  return '';
}

/** Group catalog products into families, each sorted by amount (ascending).
   @template {{ slug: string, size_mg?: number | null, size_ml?: number | null }} P
   @param {P[]} products @returns {Map<string, P[]>} */
export function groupFamilies(products) {
  const m = new Map();
  for (const p of products) {
    const k = familySlug(p.slug);
    m.set(k, [...(m.get(k) ?? []), p]);
  }
  for (const v of m.values()) v.sort((a, b) => (a.size_mg ?? a.size_ml ?? 0) - (b.size_mg ?? b.size_ml ?? 0));
  return m;
}

/** Old per-SKU URL -> family page with that amount selected (single-amount families need no query). */
export function legacyRedirects(products) {
  const out = {};
  for (const [slug, variants] of groupFamilies(products)) {
    for (const p of variants) {
      if (p.slug === slug) continue;
      out[`/products/${p.slug}`] = variants.length > 1 ? `/products/${slug}/?amount=${amountParam(p)}` : `/products/${slug}/`;
    }
  }
  return out;
}
