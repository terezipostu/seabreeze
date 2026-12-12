import { useState } from "react";
import { DayPicker } from "react-day-picker";
import { format } from "date-fns";
import { az } from "date-fns/locale/az";
import { ru } from "date-fns/locale/ru";
import { Clock3 } from "lucide-react";
import { t, useLang } from "@/i18n";
import { toLocalInput } from "@/lib/format";
import "./date-time-panel.css";

type Props = {
  type: "date" | "time" | "datetime-local";
  initial: string;
  min: string;
  max: string;
  autoFocus: boolean;
  clearable: boolean;
  onChoose: (value: string) => void;
};

const digits = (n: number) => String(n).padStart(2, "0");
const hours = Array.from({ length: 24 }, (_, i) => digits(i));
const minutes = Array.from({ length: 60 }, (_, i) => digits(i));
// Calendar cells are wall dates. Converting them through UTC can change the day.
const day = (value: string) => new Date(value.slice(0, 10) + "T12:00:00");

export function DateTimePanel({ type, initial, min, max, autoFocus, clearable, onChoose }: Props) {
  const locale = useLang() === "ru" ? ru : az;
  const [now] = useState(() => toLocalInput(new Date()));
  const hasDate = type !== "time";
  const hasTime = type !== "date";
  const today = now.slice(0, 10);
  const [date, setDate] = useState(hasDate && initial ? initial.slice(0, 10) : today);
  const [time, setTime] = useState(initial && hasTime ? initial.slice(type === "time" ? 0 : 11).slice(0, 5) : now.slice(-5));
  const [hour, minute] = time.split(":");
  const from = hasDate && min ? day(min) : undefined;
  const until = hasDate && max ? day(max) : undefined;
  const valid = (v: string) => (!min || v >= min) && (!max || v <= max);
  const value = type === "time" ? time : type === "date" ? date : date + "T" + time;
  const selected = day(date);
  const [month, setMonth] = useState(() =>
    from && selected < from ? from : until && selected > until ? until : selected
  );
  const start = from ?? new Date(Math.min(selected.getFullYear(), Number(today.slice(0, 4)) - 100), 0);
  const end = until ?? new Date(Math.max(selected.getFullYear(), Number(today.slice(0, 4)) + 100), 11);

  return (
    <>
      {hasDate && <DayPicker
        mode="single" required locale={locale} weekStartsOn={1} today={day(today)}
        selected={initial || hasTime ? selected : undefined} month={month} onMonthChange={setMonth}
        startMonth={start} endMonth={end} captionLayout="dropdown" fixedWeeks showOutsideDays
        disabled={[...(from ? [{ before: from }] : []), ...(until ? [{ after: until }] : [])]}
        autoFocus={autoFocus} navLayout="around"
        labels={{
          labelNav: () => t("picker.calendar"), labelPrevious: () => t("picker.prev"),
          labelNext: () => t("picker.next"), labelMonthDropdown: () => t("picker.month"),
          labelYearDropdown: () => t("picker.year"),
          labelDayButton: d => format(d, "d MMMM yyyy, EEEE", { locale }),
        }}
        formatters={{
          formatMonthDropdown: d => format(d, "LLLL", { locale }),
          formatWeekdayName: d => format(d, "EEEEEE", { locale }),
        }}
        onSelect={d => {
          const next = format(d, "yyyy-MM-dd");
          if (hasTime) { setDate(next); setMonth(d); }
          else if (valid(next)) onChoose(next);
        }} />}
      {hasTime && (
        <div className="sb-clock-row">
          <Clock3 size={16} aria-hidden />
          <span>{t("picker.time")}</span>
          <select aria-label={t("picker.hour")} className="sb-input" value={hour}
            autoFocus={!hasDate && autoFocus} onChange={e => setTime(e.target.value + ":" + minute)}>
            {hours.map(h => <option key={h}>{h}</option>)}
          </select>
          <strong aria-hidden>:</strong>
          <select aria-label={t("picker.minute")} className="sb-input" value={minute}
            onChange={e => setTime(hour + ":" + e.target.value)}>
            {minutes.map(m => <option key={m}>{m}</option>)}
          </select>
        </div>
      )}
      <div className="sb-picker-actions">
        {clearable && <button type="button" onClick={() => onChoose("")}>{t("common.clear")}</button>}
        {hasTime ? <>
          <button type="button" onClick={() => {
            const at = toLocalInput(new Date());
            setDate(at.slice(0, 10));
            setMonth(day(at));
            setTime(at.slice(-5));
          }}>{t("picker.now")}</button>
          <button type="button" className="sb-picker-apply" disabled={!valid(value)}
            onClick={() => onChoose(value)}>{t("common.confirm")}</button>
        </> : <button type="button" disabled={!valid(today)} onClick={() => onChoose(today)}>{t("hl.p.today")}</button>}
      </div>
    </>
  );
}
