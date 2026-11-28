import { ShieldOff } from "lucide-react";
import { Btn } from "@/components/sb/ui";
import { useDepartment } from "@/lib/department";
import { t } from "@/i18n";

/**
 * Shown when a user without the department permission lands inside a
 * department's routes (a stale session choice, a bookmark, a typed URL).
 * Feedback 02.11.2026: Daşınma and Nəqliyyat are open to Admin, Rəhbər,
 * Üst Rəhbər and Super Admin only — everyone else gets a locked tile in the
 * department window and this screen behind the URL. v2.6: Mərkəzi Anbar is
 * open to «Anbar müdiri» only, and that role opens nothing else; those two
 * cases say so with their own `text`.
 */
export function DepartmentNoAccess({ title, text, testId }: { title: string; text?: string; testId: string }) {
  const { reset } = useDepartment();
  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-[#eaf0f8] px-4 text-[#0B1F3A]" data-testid={testId}>
      <div className="sb-card flex max-w-[420px] flex-col items-center px-10 py-12 text-center">
        <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl border border-[#f0d6d3] bg-[#fdf3f2] text-[#b65a54]">
          <ShieldOff size={20} />
        </div>
        <b className="text-[17px]">{title}</b>
        <p className="mt-1.5 text-[12.5px] text-[#788da7]">{text ?? t("dept.noAccessText")}</p>
        <Btn variant="primary" className="mt-5" onClick={reset} testId="button-back-departments">{t("nav.departments")}</Btn>
      </div>
    </div>
  );
}
