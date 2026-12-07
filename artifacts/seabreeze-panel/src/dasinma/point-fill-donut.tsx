import { t } from "@/i18n";
import { qty } from "./shared";
import { fillDonutSegments, fillDonutLabel } from "./point-fill-donut-layout";

type FillPoint = { key: string; name: string; volume: number };

export function PointFillDonut({ ranking }: { ranking: readonly FillPoint[] }) {
  const total = ranking.reduce((sum, p) => sum + p.volume, 0);
  if (total <= 0) return <span className="text-[11px] text-[#73849a]">{t("hl.noData")}</span>;
  const segments = fillDonutSegments(ranking);
  const labels = segments.map(segment => {
    const amount = `${qty(segment.volume)} m³`;
    const percent = `${qty(segment.share * 100)}%`;
    return { ...segment, amount, percent, label: fillDonutLabel(segment.start, segment.end, segment.name, amount, percent) };
  });
  const small = labels.filter(s => !s.label);
  const totalText = qty(total);
  const centerSize = Math.min(24, 126 / Math.max(totalText.length, 1));
  return (
    <div className="sb-point-fill-donut" data-testid="point-fill-donut">
      <div className="sb-point-fill-chart">
        <svg viewBox="0 0 320 320" className="block h-full w-full max-w-[340px]" role="img" aria-label={`${t("hl.sh.analyticsFillRanking")}: ${totalText} m³`}>
          <title>{t("hl.sh.analyticsFillRanking")}</title>
          {labels.map(s => (
            <g key={s.key} data-testid={`fill-donut-segment-${s.key}`}>
              <title>{s.name} · {s.amount} · {s.percent}</title>
              {s.share === 1
                ? <circle cx="160" cy="160" r="96" fill="none" stroke={s.color} strokeWidth="100" />
                : <path d={s.path} fill={s.color} stroke="#fcfdff" strokeWidth={Math.min(2, s.share * 180)} strokeLinejoin="round" />}
              {s.label && <g transform={`translate(${s.label.x} ${s.label.y})`} fill={s.textColor} textAnchor="middle" pointerEvents="none">
                {s.label.lines.map((line, i) => <text key={i} y={s.label!.firstY + i * s.label!.lineHeight} fontSize={s.label!.fontSize} fontWeight="600">{line}</text>)}
                <text y={s.label.amountY} fontSize={s.label.fontSize * 1.15} fontWeight="700">{s.amount}</text>
                <text y={s.label.percentY} fontSize={s.label.fontSize * .82}>{s.percent}</text>
              </g>}
            </g>
          ))}
          <circle cx="160" cy="160" r="46" fill="#fcfdff" stroke="#ffffff" strokeWidth="2"/>
          <text x="160" y="145" fill="#60758e" fontSize="12" textAnchor="middle">{t("hl.sh.analyticsFillTotal")}</text>
          <text x="160" y="166" fill="#0b1f3a" fontSize={centerSize} fontWeight="700" textAnchor="middle" data-testid="fill-donut-total">{totalText}</text>
          <text x="160" y="181" fill="#60758e" fontSize="11" textAnchor="middle">m³</text>
        </svg>
      </div>
      {small.length > 0 && (
        <div className="sb-point-fill-small-labels space-y-1 border-t border-[#e7edf4] pt-1" data-testid="fill-donut-small-labels">
          {small.map(s => <div key={s.key} className="flex items-center gap-1.5 text-[11px] leading-tight" title={`${s.name} · ${s.amount} · ${s.percent}`}>
            <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ backgroundColor: s.color }} />
            <span className="min-w-0 flex-1 break-words">{s.name}</span>
            <b className="shrink-0 whitespace-nowrap">{s.amount}</b>
          </div>)}
        </div>
      )}
    </div>
  );
}
