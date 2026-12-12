import { useEffect, useState, type ReactNode } from "react";
import { Check } from "lucide-react";
import { useLocation } from "wouter";
import { getLang, t } from "@/i18n";
import { TV_PATH } from "@/lib/tv";

const logo = `${import.meta.env.BASE_URL}images/seabreeze-logo-alpha.png`;
const SUCCESS_EVENT = "sb:login-success-visual";
let revealed = false;

/** Purely visual overlay; neither session hydration nor authentication waits for it. */
export function BrandReveal() {
  const [location] = useLocation();
  const [visible, setVisible] = useState(() => !revealed && location !== TV_PATH);
  useEffect(() => {
    if (!visible) return;
    revealed = true;
    const hide = () => setVisible(false);
    const id = window.setTimeout(hide, 760);
    window.addEventListener("keydown", hide);
    window.addEventListener("pointerdown", hide);
    return () => {
      window.clearTimeout(id);
      window.removeEventListener("keydown", hide);
      window.removeEventListener("pointerdown", hide);
    };
  }, [visible]);
  if (!visible || location === TV_PATH) return null;
  return <div className="sb-brand-reveal no-print" aria-hidden="true">
    <div className="sb-brand-reveal-inner">
      {/* The mark occupies the first third of the original transparent wordmark. */}
      <div className="sb-brand-logo">
        <img className="sb-brand-mark" src={logo} width={720} height={226} alt="" fetchPriority="high" />
        <img className="sb-brand-name" src={logo} width={720} height={226} alt="" />
      </div>
      <div className="sb-brand-title">{t("app.name")}</div>
      <div className="sb-brand-line" />
    </div>
  </div>;
}

/** Called only from the real successful login mutation. No session data in the event. */
export function announceLoginSuccess() { window.dispatchEvent(new Event(SUCCESS_EVENT)); }

export function LoginSuccessNotice() {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const show = () => setVersion(v => v + 1);
    window.addEventListener(SUCCESS_EVENT, show);
    return () => window.removeEventListener(SUCCESS_EVENT, show);
  }, []);
  useEffect(() => {
    if (!version) return;
    const dismiss = () => setVersion(0);
    const timer = window.setTimeout(dismiss, 1400);
    window.addEventListener("pointerdown", dismiss);
    window.addEventListener("keydown", dismiss);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pointerdown", dismiss);
      window.removeEventListener("keydown", dismiss);
    };
  }, [version]);
  if (!version) return null;
  return <div key={version} className="sb-login-success no-print" role="status">
    <span><Check size={20} strokeWidth={2.5} /></span>
    {getLang() === "ru" ? "Вход выполнен" : "Giriş uğurludur"}
  </div>;
}

/** The value is always the actual formatted server value; never interpolate a false total. */
export function AnimatedMetric({ value }: { value: ReactNode }) {
  if (typeof value !== "string" && typeof value !== "number") return <>{value}</>;
  const text = String(value);
  return (
    <span className="sb-metric-digits" role="img" aria-label={text}>
      {Array.from(text).map((digit, i) => (
        <span
          aria-hidden="true"
          key={text.length - i + ":" + digit}
          className={/\d/.test(digit) ? "sb-metric-digit" : undefined}
          style={{ animationDelay: Math.min(i, 6) * 18 + "ms" }}
        >
          {digit}
        </span>
      ))}
    </span>
  );
}
