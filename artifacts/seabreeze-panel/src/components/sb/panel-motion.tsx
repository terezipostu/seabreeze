import { useEffect, useState, type ReactNode } from "react";
import { Check } from "lucide-react";
import { getLang } from "@/i18n";

const SUCCESS_EVENT = "sb:login-success-visual";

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
    <span className="sb-metric-digits">
      <span key={text} className="sb-metric-digit">{text}</span>
    </span>
  );
}
