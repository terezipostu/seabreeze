import { LANGS, t, tk, useLang, type Lang } from "@/i18n";
import { chooseLanguage } from "@/lib/language";
import { cn } from "@/lib/utils";

/** The two letters everybody knows their language by; the full name is the button's label for a screen reader. */
const CODE: Record<Lang, string> = { az: "AZ", ru: "RU" };

/**
 * «AZ | RU» — on the sign-in page and in the department window. The screen
 * changes the moment a language is pressed. `onBeforeChange` lets the page
 * keep what must survive the change (the profile name already typed).
 */
export function LanguagePicker({ className, onBeforeChange }: { className?: string; onBeforeChange?: () => void }) {
  const lang = useLang();
  return (
    <div role="group" aria-label={t("lang.label")} className={cn("inline-flex rounded-md border border-[#d7e1ed] bg-[#fcfdff] p-0.5", className)} data-testid="language-picker">
      {LANGS.map((l) => (
        <button
          key={l}
          type="button"
          lang={l}
          aria-pressed={l === lang}
          aria-label={tk("lang.name", l)}
          title={tk("lang.name", l)}
          onClick={() => {
            if (l === lang) return;
            onBeforeChange?.();
            chooseLanguage(l);
          }}
          className={cn(
            "rounded px-2.5 py-1 text-[12px] font-semibold leading-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#b4d2fa]",
            l === lang ? "bg-[#1e6fd9] text-white" : "text-[#30465f] hover:bg-[#e6eef8]",
          )}
          data-testid={`button-lang-${l}`}
        >
          {CODE[l]}
        </button>
      ))}
    </div>
  );
}
