/** Keep hyphens as typed; the lookup's canonical plate has stricter rules. */
export function registrationPlate(value: string): string {
  return value.replace(/\s+/g, "").toUpperCase();
}

export function ignorePlateKey(key: string): boolean {
  return key === "Backspace" || key === " ";
}
