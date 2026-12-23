import { Trash2 } from "lucide-react";
import { getLang, t } from "@/i18n";
import { writing } from "./writing-assist";

export function AddProjectRow({ count, onAdd }: { count: number; onAdd: () => void }) {
  const ru = getLang() === "ru";
  return (
    <>
      {count < 50 && (
        <button type="button" onClick={onAdd} className="mt-1.5 text-[11.5px] font-semibold text-[#1e6fd9]"
          data-testid="button-add-project" aria-label={ru ? "Добавить строку проекта" : "Layihə sətri əlavə et"}>
          {t("new.addLine")}
        </button>
      )}
      {count > 0 && <p className="mt-1 text-[11.5px] text-[#566b82]">
        {ru ? "В отчётах вес и количество учитываются один раз, по первому проекту."
          : "Hesabatda çəki və miqdar yalnız ilk layihə üzrə bir dəfə hesablanır."}
      </p>}
    </>
  );
}

export function RemoveProjectRow({ index, onRemove }: { index: number; onRemove: () => void }) {
  return (
    <button type="button" aria-label={`${t("rec.project")} ${index + 2} · ${t("new.removeLine")}`}
      onClick={onRemove} className="flex h-8 w-6 shrink-0 items-center justify-center rounded text-[#b45b58] hover:text-[#8e3b36]"
      data-testid={`button-remove-project-${index}`}>
      <Trash2 size={13} />
    </button>
  );
}

export function EditProjectRows({ names, onChange }: { names: string[]; onChange: (rows: string[]) => void }) {
  return (
    <div className="col-span-2 min-w-0 self-end">
      {names.map((value, i) => (
        <div key={i} className="mt-1.5 flex items-end gap-1">
          <label className="min-w-0 flex-1 text-xs text-[#566b82]">
            {t("rec.project")} {i + 2}
            <input value={value} className="sb-input mt-1" maxLength={200} {...writing("project")}
              onChange={e => onChange(names.map((name, j) => i === j ? e.target.value : name))}
              data-testid={`edit-extra-project-${i}`} />
          </label>
          <RemoveProjectRow index={i} onRemove={() => onChange(names.filter((_, j) => j !== i))} />
        </div>
      ))}
      <AddProjectRow count={names.length} onAdd={() => onChange([...names, ""])} />
    </div>
  );
}
