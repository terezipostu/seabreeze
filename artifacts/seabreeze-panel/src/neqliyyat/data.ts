/**
 * Nəqliyyat (transport) department — domain model.
 *
 * The department rents construction machinery in for the company's projects,
 * operates it, and occasionally rents its own machines out. Rental orders are
 * priced per day / week / month; operators' daily hours and overtime are
 * logged per machine and project.
 *
 * There is no accounting behind these screens yet: no table, no API and no
 * data entry. The sample records that used to be generated here were removed
 * (v2.6 §14), so every list is empty and every counter is 0 until real
 * accounting is built.
 */
import { addDays, differenceInCalendarDays, startOfMonth } from "date-fns";

export type MachineType =
  | "excavator" | "bulldozer" | "loader" | "crane" | "truck_crane"
  | "grader" | "roller" | "dump_truck" | "concrete_pump" | "telehandler";
export type Ownership = "own" | "rented";
export type MachineStatus = "working" | "idle" | "repair" | "rented_out";
export type PeriodType = "daily" | "weekly" | "monthly";
export type OrderDirection = "in" | "out";
export type OrderStatus = "pending" | "active" | "finished" | "cancelled";

export type Project = { id: number; name: string; location: string };
export type Counterparty = { id: number; name: string; phone: string };
export type Operator = { id: number; fullName: string; phone: string };
export type Machine = {
  id: number;
  code: string;
  name: string;
  type: MachineType;
  plate: string | null;
  year: number;
  ownership: Ownership;
  supplierId: number | null;
  projectId: number | null;
  operatorId: number | null;
  status: MachineStatus;
  hourlyRate: number;
  overtimeRate: number;
};
export type RentalOrder = {
  id: number;
  no: string;
  direction: OrderDirection;
  machineId: number | null;
  machineName: string;
  machineType: MachineType;
  counterpartyId: number;
  projectId: number | null;
  periodType: PeriodType;
  startDate: string; // yyyy-MM-dd
  endDate: string;
  rate: number; // AZN per period
  overtimeRate: number; // AZN per hour
  status: OrderStatus;
  note: string;
  createdAt: string;
};
export type HoursEntry = {
  id: number;
  date: string; // yyyy-MM-dd
  machineId: number;
  operatorId: number;
  projectId: number;
  normalHours: number;
  overtimeHours: number;
  note: string;
};

export type TransportState = {
  projects: Project[];
  counterparties: Counterparty[];
  operators: Operator[];
  machines: Machine[];
  orders: RentalOrder[];
  hours: HoursEntry[];
};

/** What the screens show while the department has no records of its own. */
export const EMPTY_STATE: TransportState = { projects: [], counterparties: [], operators: [], machines: [], orders: [], hours: [] };

export const MACHINE_STATUSES: MachineStatus[] = ["working", "idle", "repair", "rented_out"];
export const ORDER_STATUSES: OrderStatus[] = ["pending", "active", "finished", "cancelled"];

/** Number of billing periods between two dates, inclusive, rounded up. */
export function periodsBetween(start: string, end: string, periodType: PeriodType): number {
  const days = differenceInCalendarDays(new Date(end), new Date(start)) + 1;
  if (days <= 0) return 0;
  if (periodType === "daily") return days;
  if (periodType === "weekly") return Math.ceil(days / 7);
  return Math.ceil(days / 30);
}

export function orderTotal(o: Pick<RentalOrder, "startDate" | "endDate" | "periodType" | "rate">): number {
  return periodsBetween(o.startDate, o.endDate, o.periodType) * o.rate;
}

/** Share of an order's amount that falls inside a given month (by calendar days). */
export function orderAmountInMonth(o: RentalOrder, month: Date): number {
  const mStart = startOfMonth(month);
  const mEnd = addDays(startOfMonth(addDays(mStart, 35)), -1);
  const s = new Date(o.startDate);
  const e = new Date(o.endDate);
  const from = s > mStart ? s : mStart;
  const to = e < mEnd ? e : mEnd;
  const overlap = differenceInCalendarDays(to, from) + 1;
  if (overlap <= 0) return 0;
  const totalDays = differenceInCalendarDays(e, s) + 1;
  return Math.round((orderTotal(o) * overlap) / totalDays);
}
