import { useState } from "react";
import { useChangePassword } from "@workspace/api-client-react";
import { useToast } from "@/hooks/use-toast";
import { t } from "@/i18n";
import { apiErrorMessage } from "@/lib/format";
import { Btn, Field, FormError, Input, Modal, ModalFooter } from "./ui";

export function ChangePasswordDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { toast } = useToast();
  const [cur, setCur] = useState("");
  const [nw, setNw] = useState("");
  const [rep, setRep] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const m = useChangePassword();

  const close = () => {
    setCur(""); setNw(""); setRep(""); setErr(null);
    onClose();
  };

  const submit = () => {
    if (nw.length < 6) return setErr(t("pw.min"));
    if (nw !== rep) return setErr(t("pw.mismatch"));
    setErr(null);
    m.mutate(
      { data: { currentPassword: cur, newPassword: nw } },
      {
        onSuccess: () => { toast({ title: t("pw.done") }); close(); },
        onError: (e) => setErr(apiErrorMessage(e)),
      },
    );
  };

  return (
    <Modal open={open} onClose={close} title={t("pw.title")}>
      <form onSubmit={(e) => { e.preventDefault(); submit(); }} className="space-y-3">
        <Field label={t("pw.current")} required><Input type="password" value={cur} onChange={(e) => setCur(e.target.value)} data-testid="input-current-password" autoFocus /></Field>
        <Field label={t("pw.new")} required><Input type="password" value={nw} onChange={(e) => setNw(e.target.value)} data-testid="input-new-password" /></Field>
        <Field label={t("pw.repeat")} required><Input type="password" value={rep} onChange={(e) => setRep(e.target.value)} data-testid="input-repeat-password" /></Field>
        <FormError message={err} />
        <ModalFooter>
          <Btn onClick={close}>{t("common.cancel")}</Btn>
          <Btn type="submit" variant="primary" disabled={m.isPending || !cur} testId="button-save-password">{t("common.save")}</Btn>
        </ModalFooter>
      </form>
    </Modal>
  );
}
