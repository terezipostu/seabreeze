import { useDebouncedFilter } from "@/lib/debounced-filter";
import { useState } from "react";
import { Receipt } from "lucide-react";
import { getListBotArchiveQueryKey, useListBotArchive } from "@workspace/api-client-react";
import { t } from "@/i18n";
import { EmptyState, ErrorState, Page, Pager, SkeletonRows } from "@/components/sb/ui";
import { FilterBar, Info, MediaTile, filterParams, senderName, type DateFilter } from "@/components/sb/bot";

export default function BotArchive() {
  const [page, setPage] = useState(1);
  const { draft: filter, applied: appliedFilter, change: changeFilter } = useDebouncedFilter<DateFilter>({ search: "", dateFrom: "", dateTo: "" }, setPage);
  const params = filterParams(appliedFilter, appliedFilter.search, page);
  const q = useListBotArchive(params, { query: { queryKey: getListBotArchiveQueryKey(params), refetchInterval: 30_000 } });
  const items = q.data?.items ?? [];

  return (
    <Page title={t("nav.botArchive")} sub={t("bot.arc.sub")}>
      <FilterBar value={filter} onChange={changeFilter} placeholder={t("bot.arc.searchPh")} />
      <section className="sb-card overflow-hidden">
        {q.isLoading ? <SkeletonRows rows={5} /> : !q.data ? <ErrorState onRetry={() => q.refetch()} /> : !items.length ? (
          <EmptyState title={t("bot.arc.empty")} text={t("bot.arc.emptyText")} icon={<Receipt size={20} />} />
        ) : (
          <>
            <div className="divide-y divide-[#e7edf4]">
              {items.map((d) => (
                <div key={d.media.id} className="flex flex-col gap-3 p-3.5 sm:flex-row" data-testid={`row-archive-${d.media.id}`}>
                  <MediaTile media={d.media} label={t("bot.arc.label")} />
                  <div className="grid flex-1 grid-cols-1 content-start gap-x-5 gap-y-3 sm:grid-cols-2">
                    <Info label={t("bot.req.sender")} testId={`text-archive-sender-${d.media.id}`}>{senderName(d.sender)}</Info>
                    <Info label={t("bot.req.senderPhone")}><span className="font-mono">{d.sender.phone}</span></Info>
                    <Info label={t("bot.field.position")}>{d.sender.position}</Info>
                    <Info label={t("bot.field.company")}>{d.sender.company}</Info>
                  </div>
                </div>
              ))}
            </div>
            <Pager page={q.data.page} pageSize={q.data.pageSize} total={q.data.total} shown={items.length} onPage={setPage} />
          </>
        )}
      </section>
    </Page>
  );
}
