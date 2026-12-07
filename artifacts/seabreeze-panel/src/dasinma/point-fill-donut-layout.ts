/** Pure geometry for the fill-volume donut. Never change the relative area of a point to fit text. */
type FillPoint = { key: string; name: string; volume: number };
const CENTER = 160, OUTER = 146, INNER = 46;
const TAU = Math.PI * 2;
const COLORS = [
  { color: "#2165b5", textColor: "#ffffff" },
  { color: "#548fd2", textColor: "#0b1f3a" },
  { color: "#8cb7e8", textColor: "#0b1f3a" },
  { color: "#237f87", textColor: "#ffffff" },
  { color: "#b5d3ed", textColor: "#0b1f3a" },
  { color: "#385a9e", textColor: "#ffffff" },
  { color: "#7bb5b8", textColor: "#0b1f3a" },
  { color: "#6686c3", textColor: "#0b1f3a" },
  { color: "#a2c9b7", textColor: "#0b1f3a" },
  { color: "#506d93", textColor: "#ffffff" },
];
const xy = (r: number, angle: number) => [CENTER + r * Math.cos(angle), CENTER + r * Math.sin(angle)] as const;

export function fillDonutSegments(points: readonly FillPoint[]) {
  const valid = points.filter(p => Number.isFinite(p.volume) && p.volume > 0);
  const total = valid.reduce((n, p) => n + p.volume, 0);
  let start = -Math.PI / 2;
  return valid.map((p, i) => {
    const share = p.volume / total;
    const end = i === valid.length - 1 ? -Math.PI / 2 + TAU : start + TAU * share;
    const large = end - start > Math.PI ? 1 : 0;
    const [ox1, oy1] = xy(OUTER, start), [ox2, oy2] = xy(OUTER, end);
    const [ix1, iy1] = xy(INNER, start), [ix2, iy2] = xy(INNER, end);
    const path = `M ${ox1} ${oy1} A ${OUTER} ${OUTER} 0 ${large} 1 ${ox2} ${oy2} L ${ix2} ${iy2} A ${INNER} ${INNER} 0 ${large} 0 ${ix1} ${iy1} Z`;
    const segment = { ...p, ...COLORS[i % COLORS.length]!, share, start, end, path };
    start = end;
    return segment;
  });
}

function nameLines(name: string, limit: number): string[] {
  const words = name.trim().split(/\s+/).flatMap(word => {
    const chars = Array.from(word);
    return Array.from({ length: Math.ceil(chars.length / limit) }, (_, i) => chars.slice(i * limit, (i + 1) * limit).join(""));
  });
  const lines: string[] = [];
  for (const word of words) {
    const last = lines[lines.length - 1];
    if (last && last.length + word.length + 1 <= limit) lines[lines.length - 1] = last + " " + word;
    else lines.push(word);
  }
  return lines.length ? lines : ["—"];
}

/** Horizontal text is only drawn inside a sector if its entire estimated box
 * fits in the annulus and within the angular span. Tiny sectors remain accurate
 * and are labelled in the compact legend inside the same card. */
export function fillDonutLabel(start: number, end: number, name: string, amount: string, percent: string) {
  const mid = (start + end) / 2;
  const span = end - start;
  for (const fontSize of [14, 12, 10]) {
    for (const limit of [18, 13, 9]) {
      const lines = nameLines(name, limit);
      if (lines.length > 2) continue;
      const lineHeight = fontSize * 1.1;
      const height = (lines.length + 2) * lineHeight + 3;
      const width = Math.max(...lines.map(line => line.length * fontSize * .66), amount.length * fontSize * 1.15 * .65, percent.length * fontSize * .82 * .65) + 4;
      for (const radius of [100, 94, 106, 88, 112]) {
        const [x, y] = xy(radius, mid);
        const dx = x - CENTER, dy = y - CENTER;
        const nearX = Math.max(0, Math.abs(dx) - width / 2);
        const nearY = Math.max(0, Math.abs(dy) - height / 2);
        if (Math.hypot(nearX, nearY) < INNER + 2) continue;
        const corners = [-1, 1].flatMap(sx => [-1, 1].map(sy => [dx + sx * width / 2, dy + sy * height / 2] as const));
        const fits = corners.every(([cx, cy]) => {
          const a = Math.atan2(cy, cx) - mid;
          const delta = Math.atan2(Math.sin(a), Math.cos(a));
          return Math.hypot(cx, cy) <= OUTER - 3 && (span >= TAU - 1e-9 || Math.abs(delta) <= span / 2 - .012);
        });
        if (!fits) continue;
        const firstY = -height / 2 + fontSize;
        return { x, y, lines, fontSize, lineHeight, firstY, amountY: firstY + lines.length * lineHeight + 1, percentY: firstY + (lines.length + 1) * lineHeight + 1 };
      }
    }
  }
  return null;
}
