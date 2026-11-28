/**
 * Where a suggestion list sits under (or above) its input, in the coordinates of the page's fixed layer.
 * `visible` is what the person can really see now: on a phone the on-screen keyboard shrinks it (window.visualViewport).
 * The list opens downward when it fits; otherwise on the side with more room, and is never taller than that room,
 * never wider than the screen and never outside it.
 */
export type Box = { top: number; bottom: number; left: number; width: number };
export type Visible = { top: number; bottom: number; left: number; right: number };
export type Placement = { up: boolean; top: number; left: number; width: number; maxHeight: number };

export const LIST_MAX_HEIGHT = 224;
const GAP = 4;
const EDGE = 8;
/** Below this the list is hard to use: the other side is taken when it has more room. */
const COMFORT = 160;
const LEAST = 96;

export function placeDropdown(input: Box, visible: Visible, contentHeight: number = LIST_MAX_HEIGHT): Placement {
  const wanted = Math.min(LIST_MAX_HEIGHT, Math.max(contentHeight, 0));
  const below = visible.bottom - input.bottom - GAP - EDGE;
  const above = input.top - visible.top - GAP - EDGE;
  const up = below < Math.min(wanted, COMFORT) && above > below;
  const room = up ? above : below;
  const maxHeight = Math.max(Math.min(wanted, room), Math.min(LEAST, Math.max(room, 0)));
  const screenWidth = Math.max(visible.right - visible.left - 2 * EDGE, 0);
  const width = Math.min(input.width, screenWidth);
  const left = Math.min(Math.max(input.left, visible.left + EDGE), Math.max(visible.right - EDGE - width, visible.left + EDGE));
  // Upward the list hangs from its top edge: the page translates it up by its own height, so its bottom touches the input.
  return { up, top: up ? input.top - GAP : input.bottom + GAP, left, width, maxHeight };
}
