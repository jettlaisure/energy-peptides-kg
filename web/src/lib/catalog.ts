import data from '../data/catalog.json';
import { familySlug, amountParam, groupFamilies } from './family.js';
export { familySlug, amountParam };

export type Catalog = typeof data;
export type Product = Catalog['products'][number];
export type Faq = Catalog['faq'][number];

export const catalog: Catalog = data;
export const site = data.site;
export const products: Product[] = data.products;
export const productsBySlug = new Map(products.map((p) => [p.slug, p]));
export const productsBySku = new Map(products.map((p) => [p.sku, p]));

export function sizeLabel(p: Pick<Product, 'size_mg' | 'size_ml'>): string {
  if (p.size_mg) return `${p.size_mg} mg`;
  if (p.size_ml) return `${p.size_ml} ml`;
  return '';
}
export function unitLabel(_p?: Product): string {
  return 'per vial';   // everything is sold by the single vial (2026-09-10)
}
export function familyName(p: Product): string {
  return p.display_name || p.components.map((c) => c.name).join(' / ') || p.name;
}
export function isBlend(p: Product): boolean { return p.components.length > 1; }
/* Blends always show every component and its amount (BR-CATEGORIES), largest first. */
export function compositionLine(p: Product): string {
  if (!isBlend(p)) return '';
  return [...p.components].sort((a, b) => (b.amount_mg ?? 0) - (a.amount_mg ?? 0))
    .map((c) => (c.amount_mg ? `${c.name} ${c.amount_mg} mg` : c.name)).join(' · ');
}
/* Text as printed on the vial label: nickname, or components joined with + */
export function labelName(p: Product): string {
  return p.display_name || p.components.map((c) => c.name).join(' + ') || p.name;
}
export function labelAmount(p: Product): string {
  const base = sizeLabel(p);
  if (isBlend(p) && !p.display_name && p.components.every((c) => c.amount_mg)) return `${base} (${p.components.map((c) => c.amount_mg).join('+')})`;
  return base;
}
export function cents(usd: number | null | undefined): number {
  return Math.round(Number(usd ?? 0) * 100);
}
export function money(c: number): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(c / 100);
}
export function shippingCents(subtotal: number): number {
  const free = cents(site.free_shipping_over_usd);
  return subtotal >= free ? 0 : cents(site.shipping_usd);
}
/* ---- Product families: one page per compound, each SKU (amount per vial) an option on it ---- */
export const isAvailable = (p: Product) => p.in_stock && p.status === 'active';
export type Family = {
  slug: string;
  name: string;
  category: string;
  composition_class: string;
  composition_slug: string;
  variants: Product[];      // ascending amount
  primary: Product;         // pre-selected option: first one that can be bought, else the smallest
};
export const families: Family[] = [...groupFamilies(products)].map(([slug, variants]) => {
  const primary = variants.find(isAvailable) ?? variants.find((v) => v.status === 'active') ?? variants[0];
  return { slug, name: familyName(primary), category: primary.category, composition_class: primary.composition_class, composition_slug: primary.composition_slug, variants, primary };
});
export const familiesBySlug = new Map(families.map((f) => [f.slug, f]));
export const familyOf = (p: Product) => familiesBySlug.get(familySlug(p.slug))!;
/* Link to a SKU: its family page, with the amount pre-selected when there is a choice. */
export function productHref(p: Product): string {
  const f = familyOf(p);
  return f.variants.length > 1 ? `/products/${f.slug}/?amount=${amountParam(p)}` : `/products/${f.slug}/`;
}
export function stockState(p: Product): { cls: string; text: string } {
  return p.status === 'coming_soon' ? { cls: 'chip-off', text: 'Coming soon' } : p.in_stock ? { cls: 'chip-on', text: p.jit_backorder ? 'Available' : 'In stock' } : { cls: 'chip-off', text: 'Out of stock' };
}
/* Family-level status for cards: available if any amount can be bought. */
export function familyStock(f: Family): { cls: string; text: string } {
  const buyable = f.variants.filter(isAvailable);
  if (buyable.length) return { cls: 'chip-on', text: buyable.every((v) => v.jit_backorder) ? 'Available' : 'In stock' };
  return f.variants.every((v) => v.status === 'coming_soon') ? { cls: 'chip-off', text: 'Coming soon' } : { cls: 'chip-off', text: 'Out of stock' };
}
/* "10 · 20 · 30 mg" */
export function amountsLabel(f: Family): string {
  if (f.variants.length === 1) return sizeLabel(f.primary);
  const unit = f.primary.size_mg ? 'mg' : 'ml';
  return `${f.variants.map((v) => v.size_mg ?? v.size_ml).join(' · ')} ${unit}`;
}
/* Lowest price among amounts that can be bought (else among all); `from` when amounts differ in price. */
export function familyPrice(f: Family): { cents: number; from: boolean } {
  const pool = f.variants.some(isAvailable) ? f.variants.filter(isAvailable) : f.variants;
  const all = new Set(f.variants.map((v) => cents(v.price_usd)));
  return { cents: Math.min(...pool.map((v) => cents(v.price_usd))), from: all.size > 1 };
}

/* Browse by composition (brand copy rules §05): grouped by what a compound is, never by intended use. */
export const compositionClasses = (() => {
  const m = new Map<string, { name: string; slug: string; families: Family[] }>();
  for (const f of families) {
    const g = m.get(f.composition_slug) ?? { name: f.composition_class, slug: f.composition_slug, families: [] };
    g.families.push(f);
    m.set(f.composition_slug, g);
  }
  return [...m.values()].sort((a, b) => (a.families[0].category === 'accessory' ? 1 : 0) - (b.families[0].category === 'accessory' ? 1 : 0) || a.name.localeCompare(b.name));
})();
