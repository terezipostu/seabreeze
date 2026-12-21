import { toast } from "@/hooks/use-toast";
import { getLang } from "@/i18n";
import { chime } from "./scale-audio";

export function scaleSaved(plate: string, number: number) {
  const ru = getLang() === "ru";
  chime(660, 988);
  toast({
    title: ru ? "Запись успешно сохранена" : "QEYDİYYAT UĞURLA YADDA SAXLANILDI",
    description: <span data-testid="scale-save-success">{ru ? "Номер машины" : "Maşın nömrəsi"} — {plate}<br />{ru ? "Запись" : "Qeydiyyat"} № {number}</span>,
    className: "border-emerald-600 bg-emerald-50 text-emerald-950",
    duration: 6000,
  });
}
