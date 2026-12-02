/* Product hero gallery: every approved product photo is one square studio shot of a single vial,
   centred, so the "views" are framings of that one photo (no extra, unapproved shots). Focus points
   are fractions of the image and sit on the shared studio layout (cap ~20%, label ~60%, powder ~84%). */
export type HeroView = { label: string; focus?: [number, number]; zoom?: number };

export const HERO_VIEWS: HeroView[] = [
  { label: 'Vial' },
  { label: 'Label', focus: [0.5, 0.6], zoom: 2 },
  { label: 'Cap and seal', focus: [0.5, 0.2], zoom: 2.4 },
  { label: 'Contents', focus: [0.5, 0.84], zoom: 2.4 },
];

/** Background position (%) that puts image point `f` (0–1) mid-box at zoom `z`. */
export function focusPosition(f: number, z: number): number {
  if (z <= 1) return 50;
  const p = (f * z - 0.5) / (z - 1);
  return Math.round(Math.min(1, Math.max(0, p)) * 1000) / 10;
}

/** Inline CSS for one framing of `src`. */
export function viewStyle(src: string, v: HeroView): string {
  const z = v.zoom ?? 1;
  const [fx, fy] = v.focus ?? [0.5, 0.5];
  return [
    `background-image:url("${src}")`,
    `background-size:${z <= 1 ? 'contain' : `${z * 100}% auto`}`,
    `background-position:${focusPosition(fx, z)}% ${focusPosition(fy, z)}%`,
  ].join(';');
}
