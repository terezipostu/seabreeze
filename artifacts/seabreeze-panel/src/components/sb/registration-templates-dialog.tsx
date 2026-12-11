import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { customFetch } from "@workspace/api-client-react";
import { Btn, FormError, Modal, ModalFooter } from "@/components/sb/ui";
import { useRegistrationTemplates, registrationTemplatesKey } from "@/lib/registration-templates";
import { TEMPLATE_KINDS, type TemplateKind, type TemplateLists } from "@/lib/registration-template-search";
import { fmtNum, apiErrorMessage } from "@/lib/format";
import { t, type TKey } from "@/i18n";

const labels: Record<TemplateKind, TKey> = {
  products: "regTemplates.products", projects: "regTemplates.projects", senders: "regTemplates.senders",
  receivers: "regTemplates.receivers", makes: "regTemplates.makes", plates: "regTemplates.plates",
};
export function RegistrationTemplatesDialog({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const lists = useRegistrationTemplates(true);
  const [file, setFile] = useState<File | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ inserted: number; skipped: number } | null>(null);
  async function upload() {
    if (!file || pending) return;
    setPending(true); setError(null); setDone(null);
    try {
      if (file.size > 1_500_000) throw new Error(t("regTemplates.tooLarge"));
      const data = JSON.parse(await file.text()) as Partial<TemplateLists>;
      const result = await customFetch<{ inserted: number; skipped: number }>(registrationTemplatesKey[0], {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data), responseType: "json",
      });
      await qc.invalidateQueries({ queryKey: registrationTemplatesKey });
      setDone(result); setFile(null);
    } catch (err) { setError(apiErrorMessage(err)); }
    finally { setPending(false); }
  }
  return (
    <Modal open onClose={() => { if (!pending) onClose(); }} title={t("regTemplates.title")} description={t("regTemplates.description")} wide>
      <div className="grid gap-1 rounded-md border border-[#dce5ef] p-3 text-[13px]">
        {TEMPLATE_KINDS.map(kind => <div key={kind} className="flex justify-between gap-2"><span>{t(labels[kind])}</span><b>{lists.data ? fmtNum(lists.data[kind]?.length ?? 0) : "—"}</b></div>)}
      </div>
      {lists.isError && <FormError message={t("common.errorText")} />}
      <label className="block text-[13px] font-medium">{t("regTemplates.file")}
        <input type="file" accept=".json,application/json" className="mt-2 block w-full text-[13px]" disabled={pending} onChange={e => { setFile(e.target.files?.[0] ?? null); setError(null); setDone(null); }} data-testid="registration-templates-file" />
      </label>
      <FormError message={error} />
      {done && <p className="text-[13px] text-[#26775e]" data-testid="registration-templates-import-result">{t("regTemplates.result", { added: fmtNum(done.inserted), skipped: fmtNum(done.skipped) })}</p>}
      <ModalFooter>
        <Btn onClick={onClose} disabled={pending}>{t("common.close")}</Btn>
        <Btn variant="primary" disabled={pending || !file} onClick={() => void upload()} testId="registration-templates-import">{pending ? t("app.loading") : t("regTemplates.import")}</Btn>
      </ModalFooter>
    </Modal>
  );
}
