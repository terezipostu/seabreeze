import logo from "@/assets/seabreeze-logo-alpha.png";
import { useEffect } from "react";
import { LogOut } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { DepartmentCards } from "@/components/sb/department-cards";
import { LanguagePicker } from "@/components/sb/language-picker";
import { NoticeStrip } from "@/components/sb/notice-strip";
import { OwnProfileBlock } from "@/components/sb/profile";
import { t } from "@/i18n";

/**
 * The «Şöbəni seçin» window shown right after login and whenever the account
 * menu's «Şöbələr» entry is used. Under the plain logo sits the signed-in
 * user's profile block; below it the department cards, the same component the
 * sidebars open from their «Şöbələr» entry. Which cards open is decided by the
 * user's permissions — the server enforces the same on every request.
 */
export default function DepartmentPicker() {
  const { logout } = useAuth();
  // One-use hint for the HTML module preload on a full reload. This stores
  // no account data and has no effect on routing or access decisions.
  useEffect(() => {
    const rememberScreen = () => {
      try { sessionStorage.setItem("sb.preloadPicker", "1"); } catch { /* optional */ }
    };
    window.addEventListener("pagehide", rememberScreen);
    return () => window.removeEventListener("pagehide", rememberScreen);
  }, []);

  return (
    <div className="flex min-h-[100dvh] flex-col bg-[#eaf0f8] text-[#0B1F3A]" data-testid="screen-departments">
      <NoticeStrip />
      <div className="relative flex flex-1 items-center justify-center overflow-hidden px-4 py-10">
        <div className="pointer-events-none absolute inset-0 opacity-70" style={{ backgroundImage: "repeating-linear-gradient(to top, transparent 0 47px, #dde7f3 47px 48px), repeating-linear-gradient(to right, transparent 0 47px, #e2eaf5 47px 48px)" }} />
        <div className="sb-department-card relative w-full max-w-[640px] rounded-xl border border-[#d3dfee] bg-[#fcfdff] shadow-[0_24px_60px_-30px_rgba(11,31,58,.45)]">
          <div className="flex flex-col items-center px-6 pt-7">
            <img src={logo} alt={t("app.company")} width={720} height={226} className="h-[56px] w-auto" />
            <OwnProfileBlock withMenu={false} large className="mt-5 max-w-full" />
          </div>

          <h1 className="mt-5 border-t border-[#e3eaf3] px-5 pt-5 text-center text-[20.5px] font-bold tracking-[-.5px]" data-testid="text-dept-title">{t("dept.title")}</h1>
          <div className="p-5">
            <DepartmentCards variant="window" />
          </div>

          <div className="flex items-center justify-between gap-3 border-t border-[#e3eaf3] px-5 py-3 text-[12px]">
            <LanguagePicker />
            <button type="button" onClick={logout} className="inline-flex shrink-0 items-center gap-1 font-semibold text-[#b0463f] hover:underline" data-testid="button-dept-logout">
              <LogOut size={12} />
              {t("nav.logout")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
