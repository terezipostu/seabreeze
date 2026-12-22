import { normalizePlate } from "./text";

export type RestrictionKind = "plate" | "company" | "driver";
export type RegistrationIdentity = {
  plateNumber?: string | null;
  senderCompanyName?: string | null;
  receiverCompanyName?: string | null;
  driverName?: string | null;
};

// Use the same vehicle normalization as the registration pipeline. Names are
// exact after spacing, punctuation and case folding. No approximate name can
// cause a hard block, and no two different vehicle numbers are fuzzy matched.
export function restrictionKey(kind: RestrictionKind, raw: string) {
  if (kind === "plate") return normalizePlate(raw.normalize("NFKC"));
  return raw.normalize("NFKC").toLocaleLowerCase("az").replace(/ı/g, "i")
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

export function identityKeys(record: RegistrationIdentity) {
  const keys: [RestrictionKind, string][] = [];
  const add = (kind: RestrictionKind, raw?: string | null) => {
    const key = raw && restrictionKey(kind, raw);
    if (key) keys.push([kind, key]);
  };
  add("plate", record.plateNumber);
  add("driver", record.driverName);
  add("company", record.senderCompanyName);
  add("company", record.receiverCompanyName);
  return keys;
}
