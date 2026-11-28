/**
 * Receipt numbers this browser may give out without asking the server.
 *
 * The server sets blocks of its receipt sequence aside for one browser
 * (`POST /offline/receipt-ranges`); a number out of such a block belongs to
 * this browser alone, so a record made without internet already carries its
 * final receipt number. Numbers are given out smallest first. A number goes
 * back only when the server itself refused the record that carried it, which
 * means it was never used.
 */
export type Pool = {
  /** Numbers given back, used before the blocks. */
  free: number[];
  /** What is left of each block, in the order the blocks arrived. */
  ranges: { next: number; to: number }[];
};

/** Another block is asked for when fewer numbers than this are left. */
export const LOW_WATER = 60;

export const emptyPool = (): Pool => ({ free: [], ranges: [] });

export function poolLeft(p: Pool): number {
  return p.free.length + p.ranges.reduce((n, r) => n + Math.max(0, r.to - r.next + 1), 0);
}

export function takeNumber(p: Pool): { counter: number; pool: Pool } | null {
  if (p.free.length) {
    const free = [...p.free].sort((a, b) => a - b);
    const counter = free.shift()!;
    return { counter, pool: { free, ranges: p.ranges } };
  }
  const ranges = p.ranges.filter((r) => r.next <= r.to);
  const first = ranges[0];
  if (!first) return null;
  const rest = first.next < first.to ? [{ next: first.next + 1, to: first.to }, ...ranges.slice(1)] : ranges.slice(1);
  return { counter: first.next, pool: { free: [], ranges: rest } };
}

export function giveBack(p: Pool, counter: number): Pool {
  if (p.free.includes(counter) || p.ranges.some((r) => counter >= r.next && counter <= r.to)) return p;
  return { free: [...p.free, counter], ranges: p.ranges };
}

/** A block that overlaps what is already here is not taken: no number may be given out twice. */
export function addRange(p: Pool, range: { from: number; to: number }): Pool {
  if (!Number.isInteger(range.from) || !Number.isInteger(range.to) || range.from < 1 || range.from > range.to) return p;
  if (p.ranges.some((r) => range.from <= r.to && range.to >= r.next)) return p;
  if (p.free.some((n) => n >= range.from && n <= range.to)) return p;
  return { free: p.free, ranges: [...p.ranges, { next: range.from, to: range.to }] };
}

const BAKU_OFFSET_MS = 4 * 3_600_000;

/** «YY-NNNNNN», the same shape the server gives: the Baku year of the record and the number. */
export function formatReceiptNo(counter: number, at: Date): string {
  const year = new Date(at.getTime() + BAKU_OFFSET_MS).getUTCFullYear();
  return `${String(year % 100).padStart(2, "0")}-${String(counter).padStart(6, "0")}`;
}

export function counterOf(receiptNo: string): number | null {
  const m = /^\d{2}-(\d{6,9})$/.exec(receiptNo);
  return m ? Number(m[1]) : null;
}
