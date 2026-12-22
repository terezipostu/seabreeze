import { cleanName, normalizePlate } from "./text";
import { bakuDateString, isRealDate } from "./time";
import { HttpError } from "./http-error";

export const portalLife = 8 * 60 * 60 * 1000;
export function portalIdentity(signed: unknown, now = Date.now()) {
  if (typeof signed !== "string") return null;
  const m =
    /^company1:([1-9]\d{0,9}):([1-9]\d{0,9}):([1-9]\d{0,9}):(\d{13})$/.exec(
      signed,
    );
  if (!m || Number(m[4]) <= now || Number(m[4]) > now + portalLife) return null;
  const [account, company, generation] = [
    Number(m[1]),
    Number(m[2]),
    Number(m[3]),
  ];
  if (Math.max(account, company, generation) > 2147483647) return null;
  return { account, company, generation };
}

export type PortalIdentity = NonNullable<ReturnType<typeof portalIdentity>>;

export function requireText(value: unknown, limit: number) {
  if (
    typeof value !== "string" ||
    value.length > limit ||
    !value.trim() ||
    /[\u0000-\u001f\u007f]/.test(value)
  ) {
    throw new HttpError(400, "Yanlış məlumat");
  }
  return value;
}

export function companyUser(value: unknown) {
  const name = requireText(value, 48).trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9._-]{2,47}$/.test(name))
    throw new HttpError(400, "İstifadəçi adını yoxlayın");
  return name;
}

export function companyPassword(value: unknown) {
  const secret = requireText(value, 72);
  if (
    Array.from(secret).length < 12 ||
    secret.trim() !== secret ||
    Buffer.byteLength(secret) > 72
  ) {
    throw new HttpError(400, "Şifrə ən az 12 simvol, ən çox 72 bayt olmalıdır");
  }
  return secret;
}

export function integer(value: unknown): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 1 ||
    value > 2147483647
  ) {
    throw new HttpError(400, "Yanlış ID");
  }
  return value;
}

export function arrival(input: unknown, now = new Date()) {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new HttpError(400, "Yanlış sorğu");
  const body = input as Record<string, unknown>;
  if (
    Object.keys(body).some(
      (k) => !["day", "time", "plate", "material"].includes(k),
    )
  )
    throw new HttpError(400, "Yanlış sorğu");
  const day = requireText(body.day, 10),
    time = requireText(body.time, 5);
  if (
    !isRealDate(day) ||
    day <= bakuDateString(now) ||
    !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)
  ) {
    throw new HttpError(
      400,
      "Sabahdan başlayaraq tarix və Bakı vaxtı ilə saat seçin",
    );
  }
  const plateText = requireText(body.plate, 25);
  const plate = normalizePlate(plateText);
  if (
    !/^[\p{Letter}\p{Decimal_Number}\s._-]+$/u.test(plateText) ||
    plate.length < 2 ||
    !/^[A-Z0-9ƏÖÜĞIŞÇ]+$/.test(plate) ||
    plateText.replace(/[\s._-]/g, "").length !== plate.length
  ) {
    throw new HttpError(400, "NV nömrəsini yoxlayın");
  }
  return {
    day,
    time,
    plate,
    material: cleanName(requireText(body.material, 180))!,
  };
}

export function pageNumber(value: unknown): number {
  if (value == null) return 1;
  if (typeof value !== "string" || !/^[1-9]\d{0,5}$/.test(value))
    throw new HttpError(400, "Yanlış sorğu");
  return Number(value);
}
