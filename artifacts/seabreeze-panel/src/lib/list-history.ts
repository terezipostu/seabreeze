import type { Department } from "./stored-department";

// Only list views can be resumed. The keys are the public filter parameters
// consumed by those screens. Never remember forms, modal links or arbitrary
// parameters from an incoming URL.
const screens = {
  scale: /^\/(records|reports|daily|on-site|requests|archive-documents|vehicles|journal|corrections|catalogs|reservations|blacklist|recycle|active-devices|writing-admin|users|device-requests|bot-numbers|signatories|notices)?$/,
  hauling: /^\/dasinma(\/(cekler|novbeler|yoxlama|hesabatlar(\/detalli)?|gundelik-icmal|podratci(\/setirler)?))?$/,
  warehouse: /^\/anbar(\/muracietler)?$/,
  transport: /^\/neqliyyat(\/(texnika|sifarisler|saatlar|hesabatlar))?$/,
};
const common = ["page", "operationType", "direction", "plate", "companyId", "companyLabel",
  "projectId", "projectLabel", "productId", "productLabel"];
const fields = new Map([
  ["/records", new Set([...common, "q", "status", "origin", "dateFrom", "dateTo", "onSite",
    "senderCompanyName", "projectName", "productName", "lineUnit", "documentNo", "without",
    "excludeCancelled", "createdById", "creatorLabel"])],
  ["/reports", new Set([...common, "kind", "g", "issue", "p", "from", "to"])],
  ["/dasinma/gundelik-icmal", new Set(["date"])],
  ["/daily", new Set(["date"])],
  ["/dasinma/hesabatlar/detalli", new Set(["kind"])],
  ["/dasinma/podratci/setirler", new Set(["contractor", "project", "category", "fileId",
    "periodKey", "customFrom", "customTo", "dateFrom", "dateTo"])],
]);

export function listAddress(dept: Department, path: string, search: string) {
  if (!screens[dept].test(path)) return;
  const keep = fields.get(path);
  if (!keep || !search) return path;
  const params = new URLSearchParams();
  for (const [name, value] of new URLSearchParams(search)) {
    if (keep.has(name)) params.append(name, value);
  }
  const query = params.toString();
  return query ? path + "?" + query : path;
}

// A fixed upper bound of one entry per listed screen, even after many
// thousands of edits. Only plain menu/back destinations opt into recall.
export class ListHistory {
  private views = new Map<string, { url: string; top: number }>();

  destination = (href: string) => this.views.get(href)?.url ?? href;

  visit(path: string, url: string) {
    const previous = this.views.get(path);
    if (previous?.url === url) return previous;
    const view = { url, top: 0 };
    this.views.set(path, view);
    return view;
  }
}
