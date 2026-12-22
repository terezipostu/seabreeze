export interface WeightProfile {
  nTare: number;
  tare: number | null;
  nLoad: number;
  landmarks?: number[] | null;
  load: [number, number, number] | null;
}

export const TARE_LIMIT_KG = 300;

// Never compare a missing reading as zero. The second valid tare can
// already be compared against the first. Loads require more observations.
export function weightAlerts(
  profile: WeightProfile | undefined,
  gross?: number | null,
  tare?: number | null,
) {
  const net = gross != null && tare != null ? gross - tare : null;
  const difference =
    tare != null && profile && profile.nTare >= 1 && profile.tare != null
      ? Math.round((tare - profile.tare) * 1000) / 1000
      : null;
  let unusualLoad = false;
  if (profile?.load && profile.nLoad >= 3 && net != null && net >= 0) {
    const [q1, median, q3] = profile.load;
    unusualLoad =
      Math.abs(net - median) > Math.max(1000, median * 0.35, 1.5 * (q3 - q1));
    // A local 2-nearest-neighbours outlier detector for trucks with several
    // common loads. Fit on the per-plate quantiles, never on customer details.
    // Calibrate against leave-one-out distances, avoiding narrow margins.
    const points = profile.landmarks;
    if (
      profile.nLoad >= 20 &&
      points?.length === 19 &&
      points.every(Number.isFinite)
    ) {
      const score = (v: number, skip = -1) =>
        points
          .map((x, i) => (i === skip ? Infinity : Math.abs(x - v)))
          .sort((a, b) => a - b)[1]!;
      const distances = points.map((v, i) => score(v, i)).sort((a, b) => a - b);
      unusualLoad ||=
        score(net) > Math.max(1500, median * 0.15, 3 * distances[15]!);
    }
  }
  return {
    invalid: net != null && net < 0,
    tareDifference:
      difference != null && Math.abs(difference) > TARE_LIMIT_KG
        ? difference
        : null,
    unusualLoad,
  };
}

function folded(name: string) {
  return name
    .normalize("NFKC")
    .toLocaleLowerCase("az")
    .trim()
    .replace(/\s+/g, " ");
}

// Only a unique, close dictionary match is suggested. An adjacent
// transposition counts as one edit; grades and fractions must be identical.
function near(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  if (
    a.match(/\d+(?:[.,/×-]\d+)*/g)?.join("|") !==
    b.match(/\d+(?:[.,/×-]\d+)*/g)?.join("|")
  )
    return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.length !== b.length) {
    return a.length > b.length
      ? a.slice(i + 1) === b.slice(i)
      : a.slice(i) === b.slice(i + 1);
  }
  return (
    a.slice(i + 1) === b.slice(i + 1) ||
    (a[i] === b[i + 1] &&
      a[i + 1] === b[i] &&
      a.slice(i + 2) === b.slice(i + 2))
  );
}

export function materialLookup(products: readonly { name: string }[]) {
  const catalog = new Map(products.map((p) => [folded(p.name), p.name]));
  const sizes = new Map<number, string[]>();
  for (const key of catalog.keys()) {
    const group = sizes.get(key.length) ?? [];
    group.push(key);
    sizes.set(key.length, group);
  }
  return (raw: string) => {
    const key = folded(raw);
    if (key.length < 4 || !/\p{L}/u.test(key) || catalog.has(key)) return null;
    let found: string | null = null;
    for (let length = key.length - 1; length <= key.length + 1; length++) {
      for (const candidate of sizes.get(length) ?? []) {
        if (near(key, candidate)) {
          if (found) return null;
          found = catalog.get(candidate)!;
        }
      }
    }
    return found;
  };
}
