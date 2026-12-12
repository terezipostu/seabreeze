import { useEffect, useState } from "react";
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
    const id = window.setTimeout(() => setVisible(false), 760);
    return () => window.clearTimeout(id);
  }, [visible]);
  if (!visible || location === TV_PATH) return null;
  return <div className="sb-brand-reveal no-print" aria-hidden="true">
    <div className="sb-brand-reveal-inner">
      <img className="sb-brand-logo" src={logo} width={720} height={226} alt="" />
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
    let timer: number | undefined;
    const show = () => {
      window.clearTimeout(timer);
      setVersion(v => v + 1);
      timer = window.setTimeout(() => setVersion(0), 650);
    };
    window.addEventListener(SUCCESS_EVENT, show);
    return () => { window.removeEventListener(SUCCESS_EVENT, show); window.clearTimeout(timer); };
  }, []);
  if (!version) return null;
  return <div key={version} className="sb-login-success no-print" role="status">
    <span><Check size={20} strokeWidth={2.5} /></span>
    {getLang() === "ru" ? "Вход выполнен" : "Giriş uğurludur"}
  </div>;
}

/** The value is always the actual formatted server value; never interpolate a false total. */
export function AnimatedMetric({ value }: { value: string }) {
  return <span className="sb-metric-digits" role="img" aria-label={value}>
    {Array.from(value).map((digit, i) => <span aria-hidden="true" key={(value.length - i) + ":" + digit} className={/\d/.test(digit) ? "sb-metric-digit" : undefined}>{digit}</span>)}
  </span>;
}
