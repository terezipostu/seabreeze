import { Compass } from "lucide-react";
import { LinkBtn } from "@/components/sb/ui";
import { t } from "@/i18n";

export default function NotFound() {
  return (
    <div className="sb-enter flex min-h-[60vh] items-center justify-center">
      <div className="sb-card flex max-w-[420px] flex-col items-center px-10 py-12 text-center">
        <div className="text-[64px] font-bold leading-none tracking-[-3px] text-[#d3e1f2]">404</div>
        <div className="-mt-6 mb-4 flex h-12 w-12 items-center justify-center rounded-xl border border-[#d7e5f7] bg-[#eef4fd] text-[#1e6fd9]">
          <Compass size={20} />
        </div>
        <b className="text-[17px]">{t("nf.title")}</b>
        <p className="mt-1.5 text-[12.5px] text-[#788da7]">{t("nf.text")}</p>
        <LinkBtn href="/" variant="primary" className="mt-5" testId="link-home">{t("nf.home")}</LinkBtn>
      </div>
    </div>
  );
}
