# V5 WhatsApp decisions and document performance

Checked on 13 December 2026 against the V4 build at 51a8a13. The tests used disposable PostgreSQL databases, simulated WhatsApp recipients and synthetic documents. No production records were changed or historical messages resent.

## Approval checks

A staff member's ordinary warehouse act uses their selected supervisor. A leadership act needs a distinct active final recipient. If none is eligible when the form is submitted, the draft is kept and the bot gives a configuration error. If all assigned final recipients lose permission before the first approval, that approval remains pending. Changing a phone number does not transfer an assigned decision. Multiple eligible final recipients still produce a single decision.

An outside creator selecting the central area follows a separate preliminary warehouse check. After that check, the same eligibility rule controls both delivery and acceptance of the general approval buttons. The general recipient still needs an active explicit grant. The new routing applies to newly created requests. V5 does not rewrite old decisions or requeue skipped historical deliveries.

Existing silent duplicate handling is covered by the updated tests. Warehouse signatures require a recorded signer. The stamped leadership preview follows the chief's approval. A later approval does not stamp it twice. Status text in Azerbaijani and Russian uses the stage, avoiding hard-coded names.

## Processing work

Recipient rows are inserted in batches within the existing transaction. The unique recipient key prevents duplicate queue entries. Delivery and provider status remain separate for every recipient. The converter shares simultaneous requests for the same PDF buffer. The shared promise is discarded on success or failure. A single page bypasses multipage composition and repeated JPEG encoding.

The local preview comparison used four simultaneous readers of the same synthetic A4 document in three alternating trials per build. Both versions returned a 1500 × 2121 JPEG. Timings cover PDF-to-JPEG conversion only.

| Measurement | V4 | V5 |
| --- | ---: | ---: |
| Converter processes per trial | 4 | 1 |
| Elapsed time in ms | 1076, 522, 442 | 197, 170, 255 |
| Median in ms | 522 | 197 |

Image previews still require Python with pypdfium2 and Pillow on the API host. PDF_PREVIEW_PYTHON can select the Python executable. A normal panel visit does not run the converter.

## Verification

The previous 18 failures included obsolete expectations for replies, signatures and substitute routing. The checks were updated to verify the applicable workflows. Additional scenarios cover grant revocation, competing recipients, reassigned numbers, signed and unsigned versions, independent document previews, multipage conversion and recovery from converter errors.

All 669 API tests passed, with no skips after the local city database was available. All 177 panel tests passed. Both TypeScript checks passed. The browser restored filters across the four departments. Upgrade simulations covered five known histories, two protected local variants and a separate V4-to-V5 upgrade with local edits. These checks do not cover delivery through the live WhatsApp provider or native execution of cmd.exe on a Windows workstation.
