import { Moon, Sun } from "lucide-react";
import { t } from "@/i18n";
import { fmtNum } from "@/lib/format";
import { hourLabel, type hourlyIntensity } from "./point-hourly-intensity-layout";

/** E + K: horizontal bars, two columns within each separately labelled shift.
 * Keep a common scale across both shifts, and retain all sixteen hours.
 * Reserve readable row heights using the unused space above the hourly card.
 * All sixteen hours stay visible together in the normal desktop view. */
export function PointHourlyIntensity({ intensity }: { intensity: ReturnType<typeof hourlyIntensity> }) {
  const { shifts, max, peak } = intensity;
  return (
    <div className="sb-hourly-shift-groups" data-testid="point-hourly-intensity-groups">
      {shifts.map(shift => {
        const daytime = shift.key === "day";
        const label = t(daytime ? "hl.sh.detailDay" : "hl.sh.detailNight");
        const Icon = daytime ? Sun : Moon;
        return (
          <section key={shift.key} className="sb-hourly-shift" data-shift={shift.key} aria-label={label} data-testid={`hourly-intensity-${shift.key}`}>
            <div className="sb-hourly-shift-header">
              <span><Icon size={14} className="shrink-0" aria-hidden="true" /><span>{label}</span></span>
              <b data-testid={`hourly-intensity-${shift.key}-total`}>{fmtNum(shift.total)} {t("hl.dash.pointTripUnit")}</b>
            </div>
            <div className="sb-hourly-shift-grid">
              {shift.rows.map(({ hour, trips }) => {
                const description = `${hourLabel(hour)}–${hourLabel(hour + 1)}: ${fmtNum(trips)} ${t("hl.dash.pointTripUnit")}`;
                return (
                  <div key={hour} className="sb-hourly-shift-hour" data-peak={hour === peak} title={description} aria-label={description} data-testid={`hourly-intensity-hour-${hour}`}>
                    <span className="sb-hourly-shift-hour-time">{hourLabel(hour)}</span>
                    <span className="sb-hourly-shift-track" aria-hidden="true"><span className="sb-chart-bar sb-hourly-shift-bar" style={{ transform: `scaleX(${max > 0 ? trips / max : 0})` }} /></span>
                    <b className="sb-hourly-shift-hour-value">{fmtNum(trips)}</b>
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
