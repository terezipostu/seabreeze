# SeaBreeze panel motion trial

The four references from the owner are Search Bar V1, Glassy Login V1, Money Dashboard and the DailyFlutterUI logo reveal. The trial uses the existing SeaBreeze logo and colours.

## Scope

- The circular menu search expands in Tərəzi, Daşınma, Nəqliyyat and Mərkəzi Anbar. It matches only the current menu's visible links, locally. Exact and prefix matches take priority. Typing `muracietler` finds `Müraciətlər`. The original label is highlighted. Arrow keys move between the field and results, Enter opens a match and Escape returns to the button.
- The existing text filters in records, vehicles, catalogs, requests, the bot archive, receipts, machines and orders use the expanding field. Each page still owns its query, data source and any URL state. A nonempty query from a link stays visible. The numeric cargo filter retains its original input rules.
- The centred sign-in card retains language selection, password visibility, device approval, error and offline states. Its spinner follows the pending login request. A successful response triggers the confirmation, and the department picker opens immediately with a short turn animation.
- Scale, shift, hauling and transport metrics animate the digits of the actual formatted value. The seven-day chart animates on entry. The animations add no network requests or polling.
- The logo mark and wordmark appear in sequence during ordinary startup. The 720 ms intro does not delay session loading and dismisses on interaction. TV and the public WhatsApp form bypass the intro. Reduced motion and print modes skip the effects.

## Verification

Both the local compiled and production builds passed, including generation of the production service worker. Panel TypeScript checks and 162 tests passed. The tests used Node's test runner with the workspace's installed tsx loader. The panel package does not declare its own tsx executable.

A local Chromium run used simulated API responses and isolated browser storage. Its 23 scenarios covered sign-in, error and device states, offline and reconnect on the login page, keyboard search, permissions, the four menus, seven list filters, an order deep link, reduced motion, TV and the public form. The checks covered widths from 320 to 1366 pixels, with Azerbaijani and Russian examples. They do not measure production performance or verify a real device approval, on-site operation or offline synchronisation.

## Integration

This branch starts from the compiled-panel trial at `a12bcf4`. Apply the UI changes after that point together when testing against the integrated Phase 6 checkout. Keep the separate server and database history intact. The changes leave API handlers, roles, permission rules, journal, offline storage and the on-site page untouched. No dependency changes.
