import { writing } from "@/components/sb/writing-assist";
import logo from "@/assets/seabreeze-logo-alpha.png";
import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { KeyRound } from "lucide-react";
import { getGetMeQueryKey, getGetSettingsQueryKey, useGetSettings, useUpdateSettings, type SettingsUpdate } from "@workspace/api-client-react";
import { useToast } from "@/hooks/use-toast";
import { apiErrorMessage, fmtDT } from "@/lib/format";
import { t } from "@/i18n";
import { Btn, ErrorState, Field, FormError, Input, Page, Section, SkeletonBlock } from "@/components/sb/ui";
import { ChangePasswordDialog } from "@/components/sb/change-password";

export default function SettingsPage() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const q = useGetSettings({ query: { queryKey: getGetSettingsQueryKey() } });
  const m = useUpdateSettings();
  const [company, setCompany] = useState("");
  const [checkpoint, setCheckpoint] = useState("");
  const [footer, setFooter] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [pwOpen, setPwOpen] = useState(false);
  const init = useRef(false);

  useEffect(() => {
    if (q.data && !init.current) {
      init.current = true;
      setCompany(q.data.companyName);
      setCheckpoint(q.data.checkpointName);
      setFooter(q.data.receiptFooter);
    }
  }, [q.data]);

  const save = (data: SettingsUpdate) =>
    m.mutate({ data }, {
      onSuccess: (s) => { qc.setQueryData(getGetSettingsQueryKey(), s); qc.invalidateQueries({ queryKey: getGetMeQueryKey() }); toast({ title: t("common.saved") }); setErr(null); },
      onError: (e) => setErr(apiErrorMessage(e)),
    });

  return (
    <Page title={t("set.title")} sub={t("set.sub")} actions={<Btn onClick={() => setPwOpen(true)} testId="button-open-change-password"><KeyRound size={13} />{t("nav.changePassword")}</Btn>}>
      {q.isLoading ? <SkeletonBlock className="h-[320px]" /> : q.isError || !q.data ? <div className="sb-card"><ErrorState onRetry={() => q.refetch()} /></div> : (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-[1fr_360px]">
          <div className="space-y-3">
            <Section title={t("set.receipt")} extra={q.data.updatedAt ? <span className="text-[11.5px] text-[#7a8da4]">{fmtDT(q.data.updatedAt)}</span> : null}>
              <form className="space-y-3 px-4 pb-4" onSubmit={(e) => { e.preventDefault(); save({ companyName: company.trim(), checkpointName: checkpoint.trim(), receiptFooter: footer }); }}>
                <Field label={t("set.companyName")}><Input value={company} maxLength={200} required onChange={(e) => setCompany(e.target.value)} {...writing("company")} data-testid="input-company-name" /></Field>
                <Field label={t("set.checkpointName")}><Input value={checkpoint} maxLength={200} required onChange={(e) => setCheckpoint(e.target.value)} {...writing("place")} data-testid="input-checkpoint-name" /></Field>
                <Field label={t("set.footer")}><textarea rows={3} maxLength={300} value={footer} onChange={(e) => setFooter(e.target.value)} className="sb-input" {...writing("text")} data-testid="input-receipt-footer" /></Field>
                <FormError message={err} />
                <div className="flex justify-end"><Btn type="submit" variant="primary" disabled={m.isPending || !company.trim() || !checkpoint.trim()} testId="button-save-settings">{t("common.save")}</Btn></div>
              </form>
            </Section>
          </div>
          <Section title={t("set.preview")}>
            <div className="px-4 pb-4">
              <div className="rounded-md border border-[#dce5ef] bg-white p-4">
                <div className="flex items-start justify-between border-b-2 border-[#0b1f3a] pb-2">
                  <img src={logo} alt="SeaBreeze Construction" className="h-8 w-auto" />
                  <div className="text-right">
                    <div className="text-[12.5px] font-bold">{company || "—"}</div>
                    <div className="text-[10px] text-[#5a6d83]">{checkpoint || "—"}</div>
                  </div>
                </div>
                <div className="mt-3 space-y-1.5">
                  {[70, 90, 55].map((w) => <div key={w} className="h-1.5 rounded bg-[#edf2f8]" style={{ width: `${w}%` }} />)}
                </div>
                <p className="mt-4 text-center text-[10px] text-[#5a6d83]">{footer || "—"}</p>
              </div>
            </div>
          </Section>
        </div>
      )}
      <ChangePasswordDialog open={pwOpen} onClose={() => setPwOpen(false)} />
    </Page>
  );
}
