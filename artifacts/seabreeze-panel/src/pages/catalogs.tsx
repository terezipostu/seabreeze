import { useViewState } from "@/lib/view-memory";
import { templateIndex } from "@/lib/registration-template-search";
import { writing, searchWriting } from "@/components/sb/writing-assist";
import { WindowedRows } from "@/components/sb/windowed-body";
import { DirectorySearch } from "@/components/sb/search-field";
import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { BookOpen, Pencil, Plus, Power, Trash2 } from "lucide-react";
import {
  getListCompaniesQueryKey, getListProductsQueryKey, getListProjectsQueryKey,
  useCreateCompany, useCreateProduct, useCreateProject, useDeleteCompany, useDeleteProduct, useDeleteProject,
  useListCompanies, useListProducts, useListProjects, useUpdateCompany, useUpdateProduct, useUpdateProject, type Product, type Unit,
} from "@workspace/api-client-react";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/lib/auth";
import { RegistrationTemplatesDialog } from "@/components/sb/registration-templates-dialog";
import { UNITS, useLabels } from "@/lib/meta";
import { apiErrorMessage, fmtD, fmtNum } from "@/lib/format";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { Btn, EmptyState, ErrorState, Field, FormError, Input, Modal, ModalFooter, Page, Pill, SkeletonRows, Tabs } from "@/components/sb/ui";

type Kind = "companies" | "projects" | "products";
type Item = { id: number; name: string; isActive: boolean; createdAt: string; usageCount: number; defaultUnit?: Unit | null };

export default function Catalogs() {
  const { can } = useAuth();
  const L = useLabels();
  const qc = useQueryClient();
  const { toast } = useToast();
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [kind, setKind] = useViewState<Kind>("kind", "companies");
  const [q, setQ] = useViewState("q", "");
  const [searchKey, setSearchKey] = useState(0);
  const [inactive, setInactive] = useViewState("inactive", false);
  const [edit, setEdit] = useState<Item | "new" | null>(null);
  const params = { ...(q ? { q } : {}), ...(inactive ? { includeInactive: true } : {}) };

  const companies = useListCompanies(params, { query: { enabled: kind === "companies", queryKey: getListCompaniesQueryKey(params) } });
  const projects = useListProjects(params, { query: { enabled: kind === "projects", queryKey: getListProjectsQueryKey(params) } });
  const products = useListProducts(params, { query: { enabled: kind === "products", queryKey: getListProductsQueryKey(params) } });
  const upC = useUpdateCompany();
  const upP = useUpdateProject();
  const upPr = useUpdateProduct();
  const delC = useDeleteCompany();
  const delP = useDeleteProject();
  const delPr = useDeleteProduct();
  const [toDelete, setToDelete] = useState<Item | null>(null);
  const deleting = delC.isPending || delP.isPending || delPr.isPending;

  const active = kind === "companies" ? companies : kind === "projects" ? projects : products;
  const items = (active.data ?? []) as Item[];
  const choices = useMemo(() => templateIndex((active.data ?? []).filter(c => c.isActive).map(c => c.name), [], "senders"), [active.data]);

  const invalidate = () => {
    const key = kind === "companies" ? getListCompaniesQueryKey() : kind === "projects" ? getListProjectsQueryKey() : getListProductsQueryKey();
    qc.invalidateQueries({ queryKey: [key[0]] });
  };

  const toggle = (it: Item) => {
    const opts = { onSuccess: () => { invalidate(); toast({ title: t("common.saved") }); }, onError: (e: unknown) => toast({ title: apiErrorMessage(e), variant: "destructive" as const }) };
    const data = { isActive: !it.isActive };
    if (kind === "companies") upC.mutate({ id: it.id, data }, opts);
    else if (kind === "projects") upP.mutate({ id: it.id, data }, opts);
    else upPr.mutate({ id: it.id, data }, opts);
  };

  // Only unused rows can be deleted (the server enforces it too); rows in use are deactivated by Admin instead.
  const remove = (it: Item) => {
    const opts = {
      onSuccess: () => { invalidate(); setToDelete(null); toast({ title: t("cat.deleted"), description: it.name }); },
      onError: (e: unknown) => { setToDelete(null); toast({ title: apiErrorMessage(e), variant: "destructive" as const }); },
    };
    if (kind === "companies") delC.mutate({ id: it.id }, opts);
    else if (kind === "projects") delP.mutate({ id: it.id }, opts);
    else delPr.mutate({ id: it.id }, opts);
  };

  return (
    <Page title={t("cat.title")} sub={t("cat.sub")} actions={<>{can("catalogs.manage") && <Btn onClick={() => setTemplatesOpen(true)} testId="button-registration-templates">{t("regTemplates.title")}</Btn>}{can("catalogs.add") && <Btn variant="primary" onClick={() => setEdit("new")} testId="button-add-catalog"><Plus size={13} />{t("common.add")}</Btn>}</>}>
      {templatesOpen && <RegistrationTemplatesDialog onClose={() => setTemplatesOpen(false)} />}
      <Tabs value={kind} onChange={(k) => { setKind(k); setQ(""); setSearchKey(i => i + 1); }} items={[{ key: "companies", label: t("cat.companies") }, { key: "projects", label: t("cat.projects") }, { key: "products", label: t("cat.products") }]} />
      <section className="sb-card overflow-hidden">
        <div className="flex flex-wrap items-center gap-3 border-b border-[#e1e9f3] p-3">
          <DirectorySearch initialSearch={q} {...searchWriting(kind === "projects" ? "project" : kind === "products" ? "material" : "company", choices)} key={searchKey} className="w-full sm:w-[280px]" onApply={setQ} placeholder={t("common.search")} testId="input-search-catalog" />
          {can("catalogs.manage") && (
            <label className="flex items-center gap-2 text-[12.5px]">
              <input type="checkbox" checked={inactive} onChange={(e) => setInactive(e.target.checked)} className="accent-[#1e6fd9]" data-testid="checkbox-inactive" />
              {t("cat.showInactive")}
            </label>
          )}
        </div>
        {active.isLoading ? <SkeletonRows /> : active.isError ? <ErrorState onRetry={() => active.refetch()} /> : !items.length ? <EmptyState title={t("cat.empty")} icon={<BookOpen size={20} />} /> : (
          <div className="overflow-x-auto">
            <table className="sb-table w-full">
              <thead>
                <tr>
                  <th className="px-4 py-2.5">{t("common.name")}</th>
                  {kind === "products" && <th className="px-4">{t("cat.defaultUnit")}</th>}
                  <th className="px-4 text-right">{t("common.usage")}</th>
                  <th className="px-4">{t("common.status")}</th>
                  <th className="px-4">{t("common.createdAt")}</th>
                  <th className="px-4" />
                </tr>
              </thead>
              <WindowedRows columns={kind === "products" ? 6 : 5} items={items}>
                {(it) => (
                  <tr key={it.id} className={cn(!it.isActive && "opacity-60")} data-testid={`row-catalog-${it.id}`}>
                    <td className="px-4 py-2.5 font-semibold">{it.name}</td>
                    {kind === "products" && <td className="px-4">{it.defaultUnit ? L.unit(it.defaultUnit) : "—"}</td>}
                    <td className="px-4 text-right font-semibold">{fmtNum(it.usageCount)}</td>
                    <td className="px-4"><Pill tone={it.isActive ? "active" : "archive_import"}>{it.isActive ? t("common.active") : t("common.inactive")}</Pill></td>
                    <td className="px-4 text-[#657990]">{fmtD(it.createdAt)}</td>
                    <td className="px-4 text-right">
                      <div className="flex justify-end gap-1">
                        {can("catalogs.manage") && (
                          <>
                            <Btn variant="ghost" className="h-7 px-2" onClick={() => setEdit(it)} testId={`button-rename-${it.id}`} title={t("common.rename")}><Pencil size={12} /></Btn>
                            <Btn variant="ghost" className="h-7 px-2" onClick={() => toggle(it)} testId={`button-toggle-${it.id}`} title={it.isActive ? t("common.deactivate") : t("common.activate")}><Power size={12} /></Btn>
                          </>
                        )}
                        {can("catalogs.delete") && (
                          <Btn
                            variant="ghost"
                            className={cn("h-7 px-2", it.usageCount > 0 ? "text-[#a9b7c7]" : "text-[#b45b58] hover:text-[#8e3b36]")}
                            disabled={it.usageCount > 0}
                            onClick={() => setToDelete(it)}
                            testId={`button-delete-${it.id}`}
                            title={it.usageCount > 0 ? t("cat.deleteInUse") : t("detail.delete")}
                          >
                            <Trash2 size={12} />
                          </Btn>
                        )}
                      </div>
                    </td>
                  </tr>
                )}
              </WindowedRows>
            </table>
          </div>
        )}
      </section>
      {edit && <CatalogDialog kind={kind} item={edit === "new" ? null : edit} onClose={() => setEdit(null)} onDone={invalidate} />}
      {toDelete && (
        <Modal open onClose={() => setToDelete(null)} title={t("cat.deleteTitle")} description={kind === "companies" ? t("cat.companies") : kind === "projects" ? t("cat.projects") : t("cat.products")}>
          <p className="text-[13.5px] text-[#30465f]" data-testid="text-delete-confirm">{t("cat.deleteConfirm", { name: toDelete.name })}</p>
          <ModalFooter>
            <Btn onClick={() => setToDelete(null)}>{t("common.cancel")}</Btn>
            <Btn variant="danger" disabled={deleting} onClick={() => remove(toDelete)} testId="button-confirm-delete-catalog"><Trash2 size={13} />{t("detail.delete")}</Btn>
          </ModalFooter>
        </Modal>
      )}
    </Page>
  );
}

function CatalogDialog({ kind, item, onClose, onDone }: { kind: Kind; item: Item | null; onClose: () => void; onDone: () => void }) {
  const L = useLabels();
  const { toast } = useToast();
  const [name, setName] = useState(item?.name ?? "");
  const [unit, setUnit] = useState<string>((item as Product | null)?.defaultUnit ?? "");
  const [err, setErr] = useState<string | null>(null);
  const cC = useCreateCompany(); const uC = useUpdateCompany();
  const cP = useCreateProject(); const uP = useUpdateProject();
  const cPr = useCreateProduct(); const uPr = useUpdateProduct();
  const pending = cC.isPending || uC.isPending || cP.isPending || uP.isPending || cPr.isPending || uPr.isPending;
  const opts = { onSuccess: () => { onDone(); toast({ title: t("common.saved") }); onClose(); }, onError: (e: unknown) => setErr(apiErrorMessage(e)) };
  const submit = () => {
    const n = name.trim();
    if (!n) return setErr(t("common.required"));
    if (kind === "companies") item ? uC.mutate({ id: item.id, data: { name: n } }, opts) : cC.mutate({ data: { name: n } }, opts);
    else if (kind === "projects") item ? uP.mutate({ id: item.id, data: { name: n } }, opts) : cP.mutate({ data: { name: n } }, opts);
    else item
      ? uPr.mutate({ id: item.id, data: { name: n, defaultUnit: (unit || null) as Unit | null } }, opts)
      : cPr.mutate({ data: { name: n, ...(unit ? { defaultUnit: unit as Unit } : {}) } }, opts);
  };
  const units = L.meta?.units?.length ? L.meta.units : UNITS.map((u) => ({ key: u, label: L.unit(u) }));
  return (
    <Modal open onClose={onClose} title={item ? t("cat.editTitle") : t("cat.addTitle")} description={kind === "companies" ? t("cat.companies") : kind === "projects" ? t("cat.projects") : t("cat.products")}>
      <form onSubmit={(e) => { e.preventDefault(); submit(); }} className="space-y-3">
        <Field label={t("common.name")} required><Input value={name} onChange={(e) => setName(e.target.value)} autoFocus {...writing(kind === "projects" ? "project" : kind === "products" ? "material" : "company")} data-testid="input-catalog-name" /></Field>
        {kind === "products" && (
          <Field label={t("cat.defaultUnit")}>
            <select value={unit} onChange={(e) => setUnit(e.target.value)} className="sb-input" data-testid="select-catalog-unit">
              <option value="">—</option>
              {units.map((u) => <option key={u.key} value={u.key}>{u.label}</option>)}
            </select>
          </Field>
        )}
        <FormError message={err} />
        <ModalFooter>
          <Btn onClick={onClose}>{t("common.cancel")}</Btn>
          <Btn type="submit" variant="primary" disabled={pending} testId="button-save-catalog">{t("common.save")}</Btn>
        </ModalFooter>
      </form>
    </Modal>
  );
}
