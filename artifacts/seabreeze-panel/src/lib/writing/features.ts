// Keep Azerbaijani keyboard equivalences out of the edit budget.
export const fold = (s: string) => s.trim().replace(/\s+/gu, " ").toLocaleLowerCase("az")
  .replaceAll("ı", "i").replaceAll("ə", "e").normalize("NFD").replace(/\p{M}/gu, "");
export const latin = (s: string) => s.replaceAll("sh", "s").replaceAll("ch", "c").replaceAll("gh", "g");

// Banded optimal string alignment, including one transposed pair as one edit.
// Above the bound only the fact that a candidate is too distant matters.
export function distance(a: string, b: string, limit: number) {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  if (a === b) return 0;
  let last = new Uint16Array(b.length + 1);
  let prev = new Uint16Array(b.length + 1);
  let next = new Uint16Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    const start = Math.max(1, i - limit), end = Math.min(b.length, i + limit);
    next[0] = i;
    if (start > 1) next[start - 1] = limit + 1;
    let best = i;
    for (let j = start; j <= end; j++) {
      let v = Math.min(prev[j]! + 1, next[j - 1]! + 1, prev[j - 1]! + Number(a[i - 1] !== b[j - 1]));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, last[j - 2]! + 1);
      next[j] = v;
      best = Math.min(best, v);
    }
    if (best > limit) return limit + 1;
    if (end < b.length) next[end + 1] = limit + 1;
    [last, prev, next] = [prev, next, last];
  }
  return prev[b.length]!;
}

export function features(a: string, b: string, edits: number) {
  const length = Math.max(a.length, b.length, 1);
  let prefix = 0;
  while (prefix < a.length && a[prefix] === b[prefix]) prefix++;
  const transposed = edits === 1 && a.length === b.length && a[prefix] === b[prefix + 1] && b[prefix] === a[prefix + 1];
  return [1, 1 - edits / length, Math.min(1, edits / 4), prefix / length,
    Number(a.at(-1) === b.at(-1)), Math.abs(a.length - b.length) / length,
    Number(a.split(" ").length === b.split(" ").length), Number(transposed)];
}
