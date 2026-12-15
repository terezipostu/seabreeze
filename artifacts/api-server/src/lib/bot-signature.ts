import { createHmac, timingSafeEqual } from "node:crypto";

// The caller checks that the app secret is configured. Only report fixed reason
// codes locally. No payload, signature, digest or header value belongs in a log.
export function botSignatureFailure(raw: unknown, signature: string | undefined, secret: string) {
  if (!Buffer.isBuffer(raw)) return "raw_body_missing";
  if (!signature) return "signature_missing";
  if (!/^sha256=[a-f0-9]{64}$/.test(signature)) return "signature_format";
  const expected = createHmac("sha256", secret).update(raw).digest();
  return timingSafeEqual(expected, Buffer.from(signature.slice(7), "hex")) ? null : "signature_mismatch";
}
