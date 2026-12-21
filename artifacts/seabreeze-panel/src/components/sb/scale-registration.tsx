import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Plus } from "lucide-react";
import { getLang, t } from "@/i18n";
import { fmtDT, fmtKg } from "@/lib/format";
import { toast } from "@/hooks/use-toast";
import { scaleLink, type TakenReading } from "@/lib/scale";
import { activateScaleSound, chime, saySave, stopScaleSpeech } from "@/lib/scale-audio";
import { emptyScale, startReminders } from "@/lib/scale-reminders";
import { indexedDbStorage } from "@/lib/offline/storage";
import { claimDraft, listDrafts, newSlot, removeDraft, writeDraft, type DraftSlot, type LocalDraft } from "@/lib/offline/scale-drafts";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Btn } from "./ui";
import "./scale-registration.css";

const db = indexedDbStorage();
const ru = () => getLang() === "ru";
const other = () => ru() ? "Черновик уже изменён или отправлен из другой вкладки. Проверьте список записей."
  : "Qaralama başqa vərəqdə dəyişib və ya göndərilib. Qeydlər siyahısını yoxlayın.";
const unavailable = () => ru() ? "Не удалось сохранить черновик на этом устройстве. Не закрывайте страницу."
  : "Qaralamanı bu cihazda saxlamaq mümkün olmadı. Səhifəni bağlamayın.";
export const askToClear = () => window.confirm(ru() ? "Удалить этот несохранённый черновик?" : "Yadda saxlanılmamış qaralamanı silmək istəyirsiniz?");

function useLeaveWarning(active: boolean, released: React.RefObject<boolean>) {
  useLayoutEffect(() => {
    if (!active) return;
    const leave = () => released.current || window.confirm(ru()
      ? "Запись ещё не сохранена. Покинуть форму?"
      : "Qeydiyyat hələ yadda saxlanılmayıb. Formadan çıxmaq istəyirsiniz?");
    const unload = (event: BeforeUnloadEvent) => {
      if (released.current) return;
      event.preventDefault();
      event.returnValue = true;
    };
    // Also guard programmatic in-app navigation, Back, and the department
    // picker, which changes the shell before the router updates the URL.
    const navigation = (window as Window & { navigation?: EventTarget }).navigation;
    let accepted = false;
    const click = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      const el = event.target instanceof Element ? event.target : null;
      const anchor = el?.closest("a[href]");
      const link = anchor instanceof HTMLAnchorElement && !anchor.download && anchor.target !== "_blank"
        && anchor.origin === location.origin && anchor.href !== location.href;
      if (!link && !el?.closest('[data-testid^="tile-dept-"]:not([aria-disabled=true]),[data-testid="menu-logout"]')) return;
      if (!leave()) {
        event.preventDefault();
        event.stopImmediatePropagation();
      } else {
        accepted = true;
        setTimeout(() => { accepted = false; }, 0);
      }
    };
    const navigate = (event: Event) => {
      const nav = event as Event & { destination?: { sameDocument: boolean; url: string } };
      if (!event.cancelable || accepted || !nav.destination?.sameDocument || nav.destination.url === location.href) return;
      if (!leave()) event.preventDefault();
    };
    window.addEventListener("beforeunload", unload);
    document.addEventListener("click", click, true);
    navigation?.addEventListener("navigate", navigate);
    return () => {
      window.removeEventListener("beforeunload", unload);
      document.removeEventListener("click", click, true);
      navigation?.removeEventListener("navigate", navigate);
    };
  }, [active, released]);
}

type Snapshot = { values: { plateNumber: string }; readings: TakenReading[] };
export function useScaleDraft<T extends Snapshot>(
  slot: DraftSlot, enabled: boolean, snapshot: T | null, busy: boolean,
  restore: (data: T, claimed: DraftSlot) => void,
) {
  const [stored, setStored] = useState<LocalDraft<T>[]>([]);
  const [fault, setFault] = useState("");
  const [claiming, setClaiming] = useState(false);
  const release = useRef(false);
  useLeaveWarning(enabled && (!!snapshot || busy), release);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void listDrafts<T>(db, slot.userId).then(items => {
      if (active) setStored(items);
    }, () => { if (active) setFault(unavailable()); });
    const activate = () => activateScaleSound();
    window.addEventListener("keydown", activate, { capture: true, once: true });
    window.addEventListener("pointerdown", activate, { capture: true, once: true });
    return () => {
      active = false;
      window.removeEventListener("keydown", activate, true);
      window.removeEventListener("pointerdown", activate, true);
    };
  }, [enabled, slot.userId]);

  const previous = useRef<{ id: string; content: string } | null>(null);
  useLayoutEffect(() => {
    if (!enabled || release.current) return;
    // React Hook Form can hand out nested references. Freeze this small
    // snapshot now, before starting the asynchronous, strict IDB transaction.
    const content = snapshot ? JSON.stringify(snapshot) : "";
    const prev = previous.current;
    if (prev?.id === slot.id && prev.content === content) return;
    previous.current = { id: slot.id, content };
    if (!content) {
      if (prev?.id === slot.id && prev.content) erase();
      return;
    }
    void writeDraft(db, slot, JSON.parse(content)).then(
      ok => setFault(ok ? "" : other()), () => setFault(unavailable()),
    );
  }, [enabled, slot, snapshot]);

  function erase() {
    if (!enabled) return;
    void db.tx(tx => removeDraft(tx, slot.userId, slot.id, slot.owner)).catch(() => setFault(unavailable()));
  }
  async function select(item: LocalDraft<T>, discard = false) {
    if (claiming || snapshot || busy || (discard && !askToClear())) return;
    setClaiming(true);
    const owner = newSlot(slot.userId).owner;
    try {
      if (!await claimDraft(db, item, discard ? null : owner)) {
        setStored(await listDrafts<T>(db, slot.userId));
        toast({ title: other() });
        return;
      }
      setStored(items => items.filter(d => d.id !== item.id));
      if (!discard) restore(item.data, { id: item.id, userId: slot.userId, owner });
    } catch { setFault(unavailable()); }
    finally { setClaiming(false); }
  }
  const picker = enabled && <>
    {fault && <div role="alert" className="mb-2 rounded-md bg-red-50 p-3 text-sm font-semibold text-red-900">{fault}</div>}
    {!snapshot && !busy && stored.filter(item => item.userId === slot.userId && item.id !== slot.id).map(item =>
      <div key={item.id} data-testid="scale-draft" className="mb-2 flex flex-wrap items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
        <span className="mr-auto font-semibold">{ru() ? "Черновик" : "Qaralama"} · {item.data.values.plateNumber || "—"} · {fmtDT(new Date(item.changedAt).toISOString())}</span>
        <Btn onClick={() => void select(item)} disabled={claiming} testId="restore-scale-draft">{ru() ? "Восстановить" : "Bərpa et"}</Btn>
        <Btn onClick={() => void select(item, true)} disabled={claiming} variant="danger" testId="discard-scale-draft">{ru() ? "Удалить" : "Sil"}</Btn>
      </div>)}
  </>;
  return { picker, erase, claiming: enabled && claiming, release, conflict: other };
}

type AlertProps = {
  plate: string;
  reading: TakenReading;
  ready: boolean;
  save: (next: boolean) => void;
  nextOnly: boolean;
};

export function ScaleReminder({ plate, reading, ready, save, nextOnly }: AlertProps) {
  const [open, setOpen] = useState(false);
  const [departed, setDeparted] = useState(false);
  // A delayed timer may fire as the Baku day rolls over. A new period of
  // readiness starts its own countdown. Keep departure warnings independent.
  useEffect(() => {
    if (!ready && !departed) setOpen(false);
  }, [ready, departed]);
  useEffect(() => {
    if (!ready) return;
    const stop = startReminders(cue => {
      if (cue === "tone") chime(880);
      else if (cue === "speak") saySave();
      else setOpen(true);
    });
    return () => { stop(); stopScaleSpeech(); };
  }, [ready]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const empty = () => {
      const link = scaleLink.getSnapshot();
      return link.status === "open" && emptyScale(link.frame, reading.weightKg);
    };
    // Debounce noise. Loss of serial data is not an empty weighbridge.
    const observe = () => {
      if (!empty()) {
        clearTimeout(timer);
        timer = undefined;
        return;
      }
      if (timer !== undefined) return;
      timer = setTimeout(() => {
        timer = undefined;
        if (!empty()) return;
        setOpen(true);
        setDeparted(true);
        chime(880, 660);
        saySave();
        stop();
      }, 300);
    };
    const stop = scaleLink.watch(observe);
    observe();
    return () => { stop(); clearTimeout(timer); stopScaleSpeech(); };
  }, [reading.weightKg]);
  if (!ready && !departed) return null;
  const headline = departed
    ? (ru() ? "Машина покинула весы. Запись не сохранена!" : "Maşın tərəzidən düşdü. Qeydiyyat yadda saxlanılmayıb!")
    : (ru() ? "Внимание! Запись не сохранена!" : "Diqqət! Qeydiyyat yadda saxlanılmayıb!");
  const details = <>{ru() ? "Номер машины" : "Maşın nömrəsi"} — {plate || "—"} · {t(reading.kind === "gross" ? "rd.kind.gross" : "rd.kind.tare")} {fmtKg(reading.weightKg)} {t("common.kg")}</>;
  return (
    <>
      <div role="alert" data-testid="scale-unsaved" className="sticky top-[54px] z-10 mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-red-800 bg-red-700 px-3 py-2 text-white shadow-md">
        <AlertTriangle size={18} aria-hidden className="shrink-0" />
        <strong className="text-xs">{headline.toLocaleUpperCase(getLang())}</strong>
        <span className="ml-auto break-all text-sm font-semibold tabular-nums">{details}</span>
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent data-testid="scale-save-dialog">
          <DialogHeader>
            <DialogTitle className="pr-5 text-red-800">{headline}</DialogTitle>
            <DialogDescription className="break-words font-semibold text-slate-800">{details}</DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:flex-wrap">
            <Btn onClick={() => setOpen(false)} testId="scale-continue">{ru() ? "Продолжить ввод" : "Davam et"}</Btn>
            {ready && <>
              <Btn onClick={() => { setOpen(false); save(true); }} testId="scale-dialog-next"><Plus size={14}/>{t("new.saveNext")}</Btn>
              {!nextOnly && <Btn variant="primary" onClick={() => { setOpen(false); save(false); }} testId="scale-dialog-save"><CheckCircle2 size={14}/>{t("common.save")}</Btn>}
            </>}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>);
}
