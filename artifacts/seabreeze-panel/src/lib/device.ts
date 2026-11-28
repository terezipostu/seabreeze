/**
 * Small pieces of the «Cihaz üzrə giriş sorğuları» screen that are worth
 * getting exactly right: how shared coordinates are written and where the map
 * link leads.
 */

/** Five decimals are about one metre — finer than any position a browser reports. */
const COORD_DECIMALS = 5;

/** «40.37767, 49.89201» — latitude first, a dot as the decimal sign (the way maps take it). */
export function fmtCoords(latitude: number, longitude: number): string {
  return `${latitude.toFixed(COORD_DECIMALS)}, ${longitude.toFixed(COORD_DECIMALS)}`;
}

/**
 * Opens the point on a map in a new tab. Nothing is asked of a map service
 * until the reviewer follows the link, and the coordinates are only there
 * when the person chose to share them.
 */
export function mapUrl(latitude: number, longitude: number): string {
  const point = `${latitude.toFixed(COORD_DECIMALS)},${longitude.toFixed(COORD_DECIMALS)}`;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(point)}`;
}

/** Radius of the reported position in whole metres; nothing when the browser gave none. */
export function fmtAccuracy(accuracyM: number | null | undefined): number | null {
  if (accuracyM === null || accuracyM === undefined || !Number.isFinite(accuracyM) || accuracyM < 0) return null;
  return Math.max(1, Math.round(accuracyM));
}

/** Name and version on one line; either may be missing. Nothing at all gives null. */
export function nameWithVersion(name: string | null | undefined, version: string | null | undefined): string | null {
  const parts = [name, version].map((p) => p?.trim()).filter(Boolean);
  return parts.length ? parts.join(" ") : null;
}

/** «Bakı, Azərbaycan»; a place the address database does not know gives null. */
export function placeLabel(city: string | null | undefined, country: string | null | undefined): string | null {
  const parts = [city, country].map((p) => p?.trim()).filter(Boolean);
  return parts.length ? parts.join(", ") : null;
}

/**
 * The devices of each profile together, profiles in the order they first
 * appear and every profile's devices in the order they came — the server
 * sorts by profile name and, within a profile, newest decision first.
 */
export function groupByProfile<T extends { user: { id: number } }>(devices: readonly T[]): { user: T["user"]; devices: T[] }[] {
  const groups = new Map<number, { user: T["user"]; devices: T[] }>();
  for (const device of devices) {
    const group = groups.get(device.user.id);
    if (group) group.devices.push(device);
    else groups.set(device.user.id, { user: device.user, devices: [device] });
  }
  return [...groups.values()];
}
