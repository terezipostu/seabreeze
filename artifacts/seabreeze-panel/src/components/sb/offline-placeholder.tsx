import { CloudOff, Grid2x2, Hourglass, Plus, Truck } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { useDepartment } from "@/lib/department";
import { t } from "@/i18n";
import { Btn, LinkBtn } from "./ui";

/** Shown in place of a screen that only the server can fill, while the server cannot be reached. */
export function OfflinePlaceholder() {
  const { can, tracksTrips } = useAuth();
  return (
    <div className="sb-enter sb-card mx-auto mt-6 max-w-[560px] px-6 py-9 text-center" data-testid="screen-offline-placeholder">
      <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-[#fff3d6] text-[#a8761a]"><CloudOff size={20} /></div>
      <h1 className="mt-4 text-[19px] font-bold tracking-[-.4px]">{t("off.ph.title")}</h1>
      <p className="mx-auto mt-2 max-w-[440px] text-[13px] leading-relaxed text-[#60758e]">{t("off.ph.text")}</p>
      {tracksTrips && (
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          {can("records.create.scale") && <LinkBtn href="/records/new" variant="primary" testId="link-offline-new"><Plus size={13} />{t("nav.newRecord")}</LinkBtn>}
          <LinkBtn href="/on-site" testId="link-offline-onsite"><Truck size={13} />{t("nav.onSite")}</LinkBtn>
          <LinkBtn href="/waiting" testId="link-offline-waiting"><Hourglass size={13} />{t("nav.waiting")}</LinkBtn>
        </div>
      )}
    </div>
  );
}

/** The same for a whole department that has nothing to work with offline (Nəqliyyat, Daşınma). */
export function OfflineDepartment() {
  const { reset } = useDepartment();
  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-[#F3F7FC] px-4 py-10 text-[#0B1F3A]" data-testid="screen-offline-department">
      <div className="sb-enter sb-card w-full max-w-[520px] px-6 py-9 text-center">
        <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-[#fff3d6] text-[#a8761a]"><CloudOff size={20} /></div>
        <h1 className="mt-4 text-[19px] font-bold tracking-[-.4px]">{t("off.ph.deptTitle")}</h1>
        <p className="mx-auto mt-2 max-w-[420px] text-[13px] leading-relaxed text-[#60758e]">{t("off.ph.deptText")}</p>
        <div className="mt-5 flex justify-center">
          <Btn onClick={reset} testId="button-offline-departments"><Grid2x2 size={13} />{t("nav.departments")}</Btn>
        </div>
      </div>
    </div>
  );
}
