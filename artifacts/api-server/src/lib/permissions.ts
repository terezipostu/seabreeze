import { OPERATION_TYPES, type OperationType, type Role, type User } from "@workspace/db";

export const PERMISSION_KEYS = [
  "records.view",
  "records.history",
  "records.create.scale",
  "records.create.other",
  "records.edit",
  "records.cancel",
  "records.delete",
  "records.exit",
  "records.export.full",
  "records.export.own7d",
  "records.print",
  "corrections.create",
  "corrections.review",
  "catalogs.lookup",
  "catalogs.view",
  "catalogs.add",
  "catalogs.delete",
  "catalogs.manage",
  "vehicles.lookup",
  "vehicles.view",
  "vehicles.manage",
  "users.manage",
  "dashboard.full",
  "dashboard.shift",
  "journal.view",
  "journal.manage",
  "imports.run",
  "settings.manage",
  "settings.receipt",
  "scale.view",
  "scale.configure",
  "hauling.view",
  "hauling.export",
  "hauling.manage",
  "transport.view",
  "profiles.view",
  "offline.review",
  "devices.review",
  "notices.manage",
  "bot.manage",
  "bot.requests.view",
  "bot.requests.decide",
  "bot.archive.view",
  "cargo.view",
  "cargo.decide",
  "cargo.link",
  "warehouse.view",
  "warehouse.export",
  "warehouse.import",
  "myrequests.view",
] as const;
export type Permission = (typeof PERMISSION_KEYS)[number];

/**
 * Read scope common to every role: trip records (the two operator roles only
 * see the records of their own kind of work — see `visibleOperationTypes`
 * below; only the bulk Excel export is narrowed further per role via
 * `records.export.*`) and the plain catalog name lists used by record filters
 * and forms (`catalogs.lookup`). The catalog *screen* (`catalogs.view`) and the
 * vehicle/driver cards (`vehicles.view`) are granted per role below (feedback
 * round 3, 02.11.2026: Audit, managers and Super Admin do not see the catalog
 * screen; Audit does not see the cards either). Read endpoints must check these
 * keys explicitly instead of relying on "logged in", so a new role is denied
 * by default until it is granted here.
 *
 * `profiles.view` (v2.6): the public profile card of a colleague — name, job
 * title, contact number, photo — is readable by every current role; a role
 * added later stays without it until it is listed here.
 *
 * `cargo.view` (v2.6): «Anbar müraciətləri» in Tərəzi — the cargo of Mərkəzi
 * Anbar with its invoice, its linked records and its history.
 */
const READ_ALL: Permission[] = ["records.view", "catalogs.lookup", "profiles.view", "bot.requests.view", "bot.archive.view", "cargo.view"];

/** Driver suggestions and single-plate lookup also serve registration and offline prefetch. */
export const FLEET_LOOKUP: Permission[] = ["vehicles.view", "vehicles.lookup"];

/**
 * Mərkəzi Anbar (v2.6). «Anbar müdiri» has nothing but this department: it
 * looks at the cargo, exports it and (24.11.2026) imports cargo from Excel
 * (`warehouse.import`; also sees the requests of its own number's kind in «Müraciətlər»). Since 23.11.2026 Admin and Super Admin
 * enter the department too (`warehouse.view`, `warehouse.export`) and keep
 * their other rights. Rəhbər and Üst Rəhbər have read-only warehouse access,
 * without import, export or decision permissions.
 * The status of a request is decided in Tərəzi (`cargo.decide`), and a saved
 * record is linked to a cargo there (`cargo.link`) — Admin and Super Admin.
 */
const WAREHOUSE_MANAGER: Permission[] = ["warehouse.view", "warehouse.export", "warehouse.import"];

/**
 * Daşınma (hauling) department — a read-only view of the unloading data read
 * from its source. Nobody manages that reading in the panel (the key and the
 * address are server parameters); `hauling.manage` — Admin and Super Admin —
 * is the right to upload and remove contractor report files. Both manager
 * roles watch and export reports. Feedback 02.11.2026: for now
 * only Admin, Rəhbər, Üst Rəhbər and Super Admin enter the Daşınma and
 * Nəqliyyat departments — Audit and the operators get a locked tile (Audit's
 * access and a separate «Daşınma operatoru» role may be added later).
 */
const HAULING_VIEW: Permission[] = ["hauling.view", "hauling.export"];

/** Nəqliyyat (transport) department — same four roles as Daşınma (see above). */
const DEPARTMENTS: Permission[] = [...HAULING_VIEW, "transport.view"];

/** Roles that see the per-record change history (operators do not; they only file correction requests). */
const HISTORY: Permission[] = ["records.history"];

/**
 * Indicator connection (v2.6). `scale.view` opens the «İndikator bağlantısı»
 * screen: the live weight, the raw lines and the port choice of the post
 * computer — the weighbridge operator needs those to work. `scale.configure`
 * is for Admin and Super Admin only: the port settings and the «Bağlantı
 * yoxlanıldı» confirmation without which no official weight is accepted.
 */
const SCALE_ADMIN: Permission[] = ["scale.view", "scale.configure"];

/**
 * Operators of the same kind share one view: all weighbridge operators (role
 * key `op_1c`, kept from before v2.6) see the scale records, all Excel
 * operators see the document records; neither sees the other's. `null` means
 * "all records" (admin, managers, super admin); an empty list — none.
 */
export function visibleOperationTypes(role: Role): OperationType[] | null {
  // No trip record of Tərəzi is this role's to read; what it sees of one comes with a cargo.
  if (CENTRAL_STAFF_ROLES.includes(role) || FIELD_ROLES.includes(role)) return [];
  if (role === "op_1c") return ["scale"];
  if (role === "op_excel") return OPERATION_TYPES.filter((t) => t !== "scale" && t !== "unassigned");
  return null;
}

/**
 * The Excel operator only registers documents; there is no entry/exit tracking
 * for those records, so that role has no "register exit" action.
 */
const OPERATOR_COMMON: Permission[] = [
  ...READ_ALL.filter(p => p !== "bot.archive.view"),
  "vehicles.lookup",
  "records.export.own7d",
  "corrections.create",
  "dashboard.shift",
];

const ADMIN: Permission[] = [
  ...READ_ALL,
  ...HISTORY,
  "vehicles.view",
  "catalogs.view",
  "records.create.scale",
  "records.create.other",
  "records.edit",
  "records.cancel",
  "records.exit",
  "records.export.full",
  "records.print",
  "corrections.review",
  "catalogs.add",
  "catalogs.delete",
  "catalogs.manage",
  "vehicles.manage",
  "users.manage",
  "dashboard.full",
  "journal.view",
  "imports.run",
  "settings.receipt",
  ...SCALE_ADMIN,
  ...DEPARTMENTS,
  "hauling.manage",
  // v2.6: what was done at the post without connection and could not be applied waits for Admin («Yoxlama gözləyir»).
  "offline.review",
  // v2.6: sign-in requests from browsers a profile is not bound to («Cihaz üzrə giriş sorğuları»).
  "devices.review",
  // v2.6: notices of improvement works («Bildirişlər»).
  "notices.manage",
  "bot.manage",
  "bot.requests.decide",
  "cargo.decide",
  "cargo.link",
  // 23.11.2026: Admin (and through it Super Admin) opens the Mərkəzi Anbar department.
  ...WAREHOUSE_MANAGER,
];

/**
 * The three roles of the field hierarchy (24.11.2026). Each is tied to one WhatsApp bot number and sees ONLY the requests made from it
 * (`myrequests.view`); nothing else is open to them — every other screen and endpoint refuses them like any role without the permission.
 */
export const FIELD_ROLES: readonly Role[] = ["project_manager", "site_chief", "site_storekeeper"];

/** The kind of bot number each field role must be linked to. */
export const FIELD_ROLE_KIND = { project_manager: "project_lead", site_chief: "field_chief", site_storekeeper: "storekeeper" } as const;

/**
 * Mərkəzi anbar staff of 25.11.2026: the department opens, and nothing else does. 28.11.2026: they view the incoming and outgoing
 * requests (details, PDF) and export reports to Excel (`warehouse.export`); import, creating, editing, deleting, approving and cancelling stay closed.
 */
export const CENTRAL_STAFF_ROLES: readonly Role[] = ["chief_storekeeper", "material_coordinator", "warehouse_inspector", "work_executor", "storekeeper_assistant"];
const CENTRAL_READ: Permission[] = ["warehouse.view", "warehouse.export"];

export const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  op_1c: ["records.create.scale", "records.exit", "records.print", "scale.view", ...OPERATOR_COMMON],
  op_excel: ["records.create.other", ...OPERATOR_COMMON],
  admin: ADMIN,
  manager: [...READ_ALL, ...HISTORY, "vehicles.view", "dashboard.full", ...DEPARTMENTS, "warehouse.view"],
  top_manager: [...READ_ALL, ...HISTORY, "vehicles.view", "dashboard.full", ...DEPARTMENTS, "warehouse.view"],
  /**
   * Super Admin keeps every Admin capability except the two screens the user
   * removed from this role (catalogs and settings); the journal-hide switch
   * that used to live on the settings screen is reachable from the journal
   * itself via `journal.manage` + `settings.manage`.
   */
  super_admin: [
    ...ADMIN.filter((p) => !(p.startsWith("catalogs.") && p !== "catalogs.lookup") && p !== "settings.receipt"),
    "records.delete",
    "journal.manage",
    "settings.manage",
  ],
  project_manager: ["myrequests.view"],
  site_chief: ["myrequests.view"],
  site_storekeeper: ["myrequests.view"],
  chief_storekeeper: CENTRAL_READ,
  material_coordinator: CENTRAL_READ,
  warehouse_inspector: CENTRAL_READ,
  work_executor: CENTRAL_READ,
  storekeeper_assistant: CENTRAL_READ,
};

/** A role, or an account: the account's own switches («yalnız baxış», the bot link of an «Anbardar») change what the role gives. */
export type PermissionSubject = Role | Pick<User, "role" | "botNumberId">;

export function permissionsFor(subject: PermissionSubject): Permission[] {
  const account = typeof subject === "string" ? null : subject;
  const role = account ? account.role : (subject as Role);
  // An «Anbardar» with no bot number is a Mərkəzi anbar one (the field Anbardar is always tied to his number).
  return role === "site_storekeeper" && account && account.botNumberId === null ? CENTRAL_READ : ROLE_PERMISSIONS[role];
}

export function hasPermission(subject: PermissionSubject, permission: Permission): boolean {
  return permissionsFor(subject).includes(permission);
}
