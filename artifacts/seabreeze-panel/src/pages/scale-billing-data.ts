import { getLang } from "../i18n";

export const root = "/api/scale-billing";
export const L = (az: string, ru: string) => getLang() === "ru" ? ru : az;

export type Pair = {
  companyId: number;
  companyName: string;
  projectId: number;
  projectName: string;
};

export type Balance = Pair & {
  opening: number;
  charged: number;
  paid: number;
  balance: number;
  count: number;
};

export type Entry = Pair & {
  id: number;
  kind: "opening" | "payment" | "charge";
  amount: number;
  day: string;
  note: string;
  recordId: number | null;
  receiptNo: string | null;
  plateNumber: string | null;
  actorName: string;
  voided: boolean;
  reason: string | null;
};

export type Ledger = { items: Entry[]; total: number; pageSize: number };

// Money travels in whole qəpik. Never silently round extra digits entered in a payment.
export function parseAmount(input: string) {
  const parts = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(input.trim());
  if (!parts) return null;
  const value = Number(parts[1] + (parts[2] ?? "").padEnd(2, "0"));
  return value > 0 && value <= 999_999_999 ? value : null;
}

export function amountInput(value: number) {
  return Math.floor(value / 100) + "," + String(value % 100).padStart(2, "0");
}
export function money(value: number) {
  const amount = Math.abs(value);
  const major = Math.floor(amount / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, "\u00a0");
  return (value < 0 ? "−" : "") + major + "," + String(amount % 100).padStart(2, "0") + "\u00a0₼";
}
export function entryTitle(kind: Entry["kind"]) {
  if (kind === "payment") return L("Ödəniş", "Платёж");
  return kind === "opening" ? L("Əvvəlki borc", "Прежний долг") : L("Xidmət haqqı", "Услуга");
}
export function balanceTitle(value: number) {
  return value < 0 ? L("Avans", "Аванс") : L("Qalıq borc", "Остаток долга");
}
export function matches(row: Pair, company: number, project: number) {
  return (!company || row.companyId === company) && (!project || row.projectId === project);
}

export type MovementDialog =
  | { kind: "opening"; company: CatalogRow | null; project: CatalogRow | null }
  | { kind: "payment"; company: CatalogRow | null; project: CatalogRow | null }
  | { kind: "void"; entry: Entry };
type CatalogRow = { id: number; label: string };

export type Rule = Pair & {
  id: number;
  side: "sender" | "receiver";
  rate: number;
  startsAt: string;
  endsAt: string | null;
};
export type Snapshot = { rules: Rule[]; balances: Balance[]; historyPairs: Pair[] };
export type RuleDialog =
  | { kind: "new"; side?: Rule["side"]; company: CatalogRow | null; project: CatalogRow | null }
  | { kind: "edit" | "restart" | "close"; rule: Rule };
export type BillingDialog = RuleDialog | MovementDialog;

export function payer(side: Rule["side"]) {
  return side === "sender" ? L("Göndərən", "Отправитель") : L("Qəbul edən", "Получатель");
}
export function tariff(rule: Rule) {
  return money(rule.rate) + L(" / qeyd", " / запись");
}
export function picks(pair: Pair) {
  return {
    company: { id: pair.companyId, label: pair.companyName },
    project: { id: pair.projectId, label: pair.projectName },
  };
}


// An advance on one project never conceals a debt on another. The count is
// the number of project charges, since a single trip can include several.
export function aggregate(rows: Balance[]) {
  return rows.reduce((t, r) => ({
    opening: t.opening + r.opening, charged: t.charged + r.charged, paid: t.paid + r.paid,
    count: t.count + r.count, due: t.due + Math.max(0, r.balance), credit: t.credit + Math.max(0, -r.balance),
  }), { opening: 0, charged: 0, paid: 0, count: 0, due: 0, credit: 0 });
}
