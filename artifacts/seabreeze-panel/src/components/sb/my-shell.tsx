import type { ReactNode } from "react";
import { t } from "@/i18n";
import { OwnProfileBlock } from "./profile";

const logo = `${import.meta.env.BASE_URL}images/seabreeze-logo-alpha.png`;

/**
 * The frame of the three field roles (Layihə Rəhbəri, Sahə Rəisi, Sahə Anbardarı): the logo, their own name with the menu for the
 * password and the sign-out, and the one page. No department choice, no menu — nothing else is open to them.
 */
export function MyShell({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-[100dvh] bg-[#F3F7FC] text-[#0B1F3A]" data-testid="my-shell">
      <header className="sticky top-0 z-20 flex h-[60px] items-center justify-between gap-3 border-b border-[#dde5ef] bg-[#fcfdff]/95 px-4 backdrop-blur sm:px-6">
        <img src={logo} alt={t("app.company")} className="h-8 w-auto" />
        <OwnProfileBlock className="max-w-[60%]" />
      </header>
      <main className="mx-auto max-w-[1000px] px-4 py-5 sm:px-6">{children}</main>
    </div>
  );
}
