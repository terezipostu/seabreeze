import { constructionRole, constructionSummary } from "../lib/construction-dashboard";
import { pool, type User } from "@workspace/db";
import { GetHaulingDashboardQueryParams, ListCargoQueryParams } from "@workspace/api-zod";
import { can } from "../lib/auth";
import { bakuDateString } from "../lib/time";
import { prepareSummary, type Summary } from "../lib/shared-read";
import { operatorSummary, scaleSummary } from "./dashboard";
import { haulingSummary } from "./hauling";
import { warehouseSummary } from "./cargo";

// A client hint is only a scheduling preference. Never take a user, filters,
// permissions or a destination URL from it. The real GET still authenticates
// and authorizes its caller before it can consume any prepared result.
export function entrySummaries(user: User, hint: string, now: Date): Summary[] {
  const today = bakuDateString(now);
  const dates = { dateFrom: today, dateTo: today };
  const choices: Summary[] = [];
  if ((hint === "hauling" || hint === "picker") && can(user, "hauling.view")) {
    const leadership = user.role === "manager" || user.role === "top_manager";
    choices.push(haulingSummary(user.role, GetHaulingDashboardQueryParams.parse(leadership ? dates : {})));
  }
  if ((hint === "scale" || hint === "picker") && can(user, "records.view")) {
    if (can(user, "dashboard.full")) choices.push(constructionRole(user)
      ? constructionSummary(user.role, today, today) : scaleSummary(user.role, today, today));
    else if (can(user, "dashboard.shift")) choices.push(operatorSummary(user, dates, now));
  }
  if ((hint === "warehouse" || hint === "picker") && choices.length < 2 && can(user, "warehouse.view")) {
    choices.push(warehouseSummary(user, ListCargoQueryParams.parse({ ...dates, page: "1" })));
  }
  return choices;
}

export function prepareEntry(user: User, session: string | undefined, hint: string | undefined) {
  const enabled = process.env.SEABREEZE_ENTRY_READS ?? process.env.SEABREEZE_LOCAL_POOL;
  if (!session || !hint || enabled !== "1" || pool.waitingCount) return;
  // Keep the same conservative budget even for single-statement dashboards.
  // The fallback can still take up to four connections per summary.
  const capacity = Math.floor((8 - (pool.totalCount - pool.idleCount)) / 4);
  if (capacity < 1) return;
  try {
    for (const task of entrySummaries(user, hint, new Date()).slice(0, capacity)) {
      prepareSummary(session, task);
    }
  } catch { /* A failed optimization must never prevent sign-in. */ }
}
