/** Every segment occupies the full track before scaling. Position and length
 * share a coordinate system, so adjacent segments stay joined while moving. */
export function barTransform(value: number, max: number, offset = 0): string {
  if (!(max > 0)) return "scaleX(0)";
  const start = Math.min(1, Math.max(0, offset / max));
  const ratio = Math.min(1 - start, Math.max(0, value / max));
  return `translateX(${start * 100}%) scaleX(${ratio})`;
}
