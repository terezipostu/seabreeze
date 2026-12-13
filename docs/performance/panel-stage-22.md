# V22 · First opening and sign-in

The V21 benchmark focused on returning directly to a department. It
missed the login form and the department picker on a new tab. In a
follow-up three-pair desktop check the saved-session picker became fully
uncovered at a median 205 ms on V20 and 226 ms on V21. Other paths varied.
That sample cannot establish the cause of a particular workstation delay.

## Changes from V21

- Register the four department modules in the signed-in shell again. The
  early preparation of an exact saved home waits for registration and
  checks that the path and department still match. Explicit navigation,
  offline route scheduling and the VS Code launcher are unchanged.
- A tab without a selection uses a code-only hint from the existing local
  session request. It avoids loading the login form and form library on
  the way to the picker. Aborted and failed network requests supply no
  hint. The session query still makes the access decision.
- Remove the startup layer when the login page, signed-in shell or retry
  screen mounts. Previously it ran a separate 90 ms exit animation after
  the session decision. The branding while waiting, the logo and department
  on the login page, reduced motion and the timeout fallback remain.

## Comparison with V21 at f3cfb04e8513

Both compiled clients ran in alternating order in Chromium on Linux with
the same API code, disposable PostgreSQL, a warmed connection pool and an
artificial 154 ms delay each way between API and database. The browser
used synthetic accounts, no service worker and no HTTP cache. The fixture
included 88,000 scale records, 21,057 hauling operations and 3,000 warehouse
entries. The login test used the normal password flow for a synthetic
super admin. Device approval was tested separately.

Each normal-speed row below covers eight runs per version at widths
1,366 and 390. The last two rows belong to the same login runs as the first.
Times are independent medians in milliseconds.

| Milestone | V21 | V22 |
| --- | ---: | ---: |
| Login input present, startup layer removed | 241.5 | 164.5 |
| Valid cookie, empty browser storage, picker uncovered | 538.5 | 463 |
| Saved session restored from IndexedDB, picker uncovered | 202.5 | 118 |
| Submit to department picker | 799 | 771.5 |
| Login API duration seen in browser | 752 | 735.5 |

The browser sampled the first frame with the target element present
and the startup layer gone. V21 allowed clicks through the fading layer.
The input alone appeared at 148 ms in V21 and 164.5 ms in V22, so the
main improvement is visual. Median JavaScript requests through the picker
fell from 15 to 7 for an existing session and from 15 to 10 on password
sign-in. The password endpoint, session validation, device rules and
database code are unchanged. The small difference in submission time can
include ordinary run-to-run variation.

## Threefold CPU slowdown

Four runs per path and version used the same latency. At this sample size
the results describe the test machine only.

| Median, ms | V21 | V22 |
| --- | ---: | ---: |
| Login uncovered | 566 | 431.5 |
| Valid cookie, empty browser storage, picker uncovered | 707 | 606.5 |
| Saved session, picker uncovered | 352.5 | 312.5 |
| Submit to department picker | 872 | 855.5 |

Across the two comparisons each measured navigation made one session
request. Each password submission made one login request. The timings
exclude server launch and installing a new version. No business data,
actual user credentials or production services were used.

## Verification and use

Panel type checking, the compiled client build, 226 panel tests and 30
launcher tests passed. Browser checks covered both languages, focus,
reduced motion, invalid credentials, pending and blocked devices, account
changes, deep links, restricted menus and public forms.

From the VS Code terminal at the project root, stop a running server with
`stop` and wait for shutdown. Run `node .\.cache\sb-panel.cjs update`
once. Compilation during the update is separate from browser opening.
Later starts use `node .\.cache\sb-panel.cjs`.
