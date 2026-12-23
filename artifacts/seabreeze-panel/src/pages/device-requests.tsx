import { useViewState } from "@/lib/view-memory";
import { refreshNavigation } from "@/lib/scale-navigation";
import { useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ExternalLink, MonitorSmartphone, ShieldCheck, ShieldX } from "lucide-react";
import {
  getCountDeviceRequestsQueryKey,
  getGetUserProfileQueryKey,
  getListDevicesQueryKey,
  getListUsersQueryKey,
  useApproveDevice,
  useCountDeviceRequests,
  useListDevices,
  useRejectDevice,
  useUnblockDevice,
  type DeviceEntry,
  type DeviceUser,
} from "@workspace/api-client-react";
import { useToast } from "@/hooks/use-toast";
import { fmtAccuracy, fmtCoords, groupByProfile, mapUrl, nameWithVersion, placeLabel } from "@/lib/device";
import { apiErrorMessage, fmtDT } from "@/lib/format";
import { useLabels } from "@/lib/meta";
import { t, tk, type TKey } from "@/i18n";
import { cn } from "@/lib/utils";
import { Btn, EmptyState, ErrorState, FormError, Modal, ModalFooter, Page, Pill, SkeletonRows, Tabs } from "@/components/sb/ui";
import { ProfileAvatar, ProfileName } from "@/components/sb/profile";

type Tab = "pending" | "approved" | "blocked";
type Decision = "approve" | "reject" | "unblock";

const DECISION: Record<Decision, { title: TKey; text: TKey; confirm: TKey; done: TKey; variant: "primary" | "danger" }> = {
  approve: { title: "dev.approveTitle", text: "dev.approveText", confirm: "dev.approve", done: "dev.approved", variant: "primary" },
  reject: { title: "dev.rejectTitle", text: "dev.rejectText", confirm: "dev.reject", done: "dev.rejected", variant: "danger" },
  unblock: { title: "dev.unblockTitle", text: "dev.unblockText", confirm: "dev.unblock", done: "dev.unblocked", variant: "primary" },
};

/**
 * «Cihaz üzrə giriş sorğuları»: sign-in attempts with the right password from
 * a device that is not approved for the profile, and the devices every bound
 * profile has. «Təsdiq edirəm» adds the device to the profile, «Rədd edirəm»
 * blocks it for that profile until «Bloku qaldır».
 */
export default function DeviceRequests() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [tab, setTab] = useViewState<Tab>("tab", "pending");
  const params = { status: tab };
  const q = useListDevices(params, { query: { queryKey: getListDevicesQueryKey(params), refetchInterval: tab === "pending" ? 30_000 : false } });
  const count = useCountDeviceRequests({ query: { queryKey: getCountDeviceRequestsQueryKey(), refetchInterval: 30_000, retry: false } });
  const [ask, setAsk] = useState<{ decision: Decision; device: DeviceEntry } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const approve = useApproveDevice();
  const reject = useRejectDevice();
  const unblock = useUnblockDevice();
  const busy = approve.isPending || reject.isPending || unblock.isPending;

  const refresh = (userId?: number) => {
    // Every list of this screen, the number in the menu, and the blue mark next to the profile's name.
    refreshNavigation(qc);
    for (const key of [getListDevicesQueryKey(), getCountDeviceRequestsQueryKey(), getListUsersQueryKey()]) qc.invalidateQueries({ queryKey: [key[0]] });
    if (userId !== undefined) qc.invalidateQueries({ queryKey: getGetUserProfileQueryKey(userId) });
  };
  const shut = () => { setAsk(null); setErr(null); };
  const open = (decision: Decision, device: DeviceEntry) => { setErr(null); setAsk({ decision, device }); };

  const confirm = () => {
    if (!ask || busy) return;
    setErr(null);
    const { decision, device } = ask;
    const mutation = decision === "approve" ? approve : decision === "reject" ? reject : unblock;
    mutation.mutate({ id: device.id }, {
      onSuccess: () => { toast({ title: t(DECISION[decision].done) }); shut(); refresh(device.user.id); },
      // Somebody else has decided already, or the request is gone: the list shows how it stands now.
      onError: (e) => { setErr(apiErrorMessage(e)); refresh(device.user.id); },
    });
  };

  const items = q.data ?? [];
  const pending = count.data?.pending ?? 0;
  const tabs: { key: Tab; label: ReactNode }[] = [
    {
      key: "pending",
      label: (
        <>
          {t("dev.tab.pending")}
          {pending > 0 && <span className="rounded bg-[#fff0cf] px-1.5 py-0.5 text-[11.5px] font-semibold leading-none text-[#9b6b14]" data-testid="badge-tab-pending">{pending}</span>}
        </>
      ),
    },
    { key: "approved", label: t("dev.tab.approved") },
    { key: "blocked", label: t("dev.tab.blocked") },
  ];

  return (
    <Page title={t("nav.deviceRequests")} sub={t("dev.sub")}>
      <Tabs value={tab} onChange={(next) => setTab(next)} items={tabs} />
      {q.isLoading ? <section className="sb-card"><SkeletonRows rows={4} /></section> : !q.data ? <section className="sb-card"><ErrorState onRetry={() => q.refetch()} /></section> : !items.length ? (
        <section className="sb-card">
          {tab === "pending" ? <EmptyState title={t("dev.empty.pending")} text={t("dev.empty.pendingText")} icon={<MonitorSmartphone size={20} />} />
            : tab === "approved" ? <EmptyState title={t("dev.empty.approved")} text={t("dev.empty.approvedText")} icon={<ShieldCheck size={20} />} />
              : <EmptyState title={t("dev.empty.blocked")} icon={<ShieldX size={20} />} />}
        </section>
      ) : tab === "pending" ? (
        <div className="space-y-3">
          {items.map((d) => (
            <section key={d.id} className="sb-card p-4" data-testid={`card-device-${d.id}`} data-status={d.status}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <ProfileHead user={d.user} extra={<Pill tone="pending" testId="pill-device-status">{t("dev.status.pending")}</Pill>} />
                <div className="flex flex-wrap items-center gap-2">
                  <Btn variant="danger" onClick={() => open("reject", d)} testId={`button-device-reject-${d.id}`}>{t("dev.reject")}</Btn>
                  <Btn variant="primary" onClick={() => open("approve", d)} testId={`button-device-approve-${d.id}`}>{t("dev.approve")}</Btn>
                </div>
              </div>
              <div className="mt-4 grid grid-cols-1 gap-x-5 gap-y-3 border-t border-[#e7edf4] pt-3.5 sm:grid-cols-2 lg:grid-cols-4">
                <Info label={t("dev.profileId")} testId="text-device-username"><code className="text-[13px]">{d.user.username}</code></Info>
                <Info label={t("dev.attemptAt")} testId="text-device-requested">{fmtDT(d.requestedAt)}</Info>
                <DeviceFacts device={d} />
                {d.attemptCount > 1 && (
                  <>
                    <Info label={t("dev.attempts")} testId="text-device-attempts">{d.attemptCount}</Info>
                    <Info label={t("dev.lastAttempt")}>{fmtDT(d.lastAttemptAt)}</Info>
                  </>
                )}
                <Coordinates device={d} />
              </div>
            </section>
          ))}
        </div>
      ) : (
        <div className="space-y-3">
          {groupByProfile(items).map(({ user, devices }) => (
            <section key={user.id} className="sb-card" data-testid={`card-profile-devices-${user.id}`}>
              <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <ProfileHead user={user} extra={<code className="text-[12px] text-[#60758e]" data-testid="text-device-username">{user.username}</code>} />
                <span className="rounded bg-[#eef3f9] px-2 py-1 text-[12px] font-semibold text-[#30465f]" data-testid="text-device-count">{t("dev.count", { n: devices.length })}</span>
              </div>
              {devices.map((d) => (
                <div key={d.id} className="border-t border-[#e7edf4] px-4 py-3.5" data-testid={`row-device-${d.id}`} data-status={d.status}>
                  <div className="grid grid-cols-1 gap-x-5 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
                    <DeviceFacts device={d} />
                    {d.status === "approved" ? (
                      <>
                        <Info label={t("dev.bound")} testId="text-device-bound">{boundText(d)}</Info>
                        <Info label={t("dev.lastSeen")} testId="text-device-last-seen">{fmtDT(d.lastSeenAt)}</Info>
                      </>
                    ) : (
                      <>
                        <Info label={t("dev.blocked")} testId="text-device-blocked">{blockedText(d)}</Info>
                        <Info label={t("dev.lastAttempt")}>{fmtDT(d.lastAttemptAt)}</Info>
                        <Info label={t("dev.attempts")} testId="text-device-attempts">{d.attemptCount}</Info>
                      </>
                    )}
                    <Coordinates device={d} />
                  </div>
                  {d.status === "blocked" && (
                    <div className="mt-3 flex justify-end">
                      <Btn onClick={() => open("unblock", d)} testId={`button-device-unblock-${d.id}`}>{t("dev.unblock")}</Btn>
                    </div>
                  )}
                </div>
              ))}
            </section>
          ))}
        </div>
      )}

      <p className="mt-4 text-[11.5px] leading-[1.6] text-[#7a8da4]" data-testid="text-geo-note">
        {t("dev.geoNote")}{" "}
        <a href="https://db-ip.com" target="_blank" rel="noopener noreferrer" className="font-semibold text-[#1e6fd9] hover:underline" data-testid="link-geo-source">{t("dev.geoSource")}</a>
      </p>

      <Modal
        open={!!ask}
        onClose={shut}
        title={ask ? t(DECISION[ask.decision].title) : ""}
        description={ask ? `${ask.device.user.fullName} · ${ask.device.deviceCode}` : undefined}
      >
        {ask && (
          <>
            <p className="text-[13px] leading-relaxed text-[#30465f]" data-testid="text-device-confirm">{t(DECISION[ask.decision].text, { name: ask.device.user.fullName })}</p>
            <FormError message={err} />
            <ModalFooter>
              <Btn onClick={shut}>{t("common.cancel")}</Btn>
              <Btn variant={DECISION[ask.decision].variant} onClick={confirm} disabled={busy} testId="button-device-confirm">{t(DECISION[ask.decision].confirm)}</Btn>
            </ModalFooter>
          </>
        )}
      </Modal>
    </Page>
  );
}

function boundText(d: DeviceEntry): string {
  const at = fmtDT(d.decidedAt);
  if (d.approvedVia === "first_login") return t("dev.via.first_login", { at });
  return d.decidedByName ? t("dev.via.adminName", { name: d.decidedByName, at }) : t("dev.via.admin", { at });
}

function blockedText(d: DeviceEntry): string {
  const at = fmtDT(d.decidedAt);
  return d.decidedByName ? t("dev.blockedAtName", { name: d.decidedByName, at }) : t("dev.blockedAt", { at });
}

/** Photo, name and role of the profile a device belongs to; the name opens the profile card. */
function ProfileHead({ user, extra }: { user: DeviceUser; extra?: ReactNode }) {
  const L = useLabels();
  return (
    <div className="flex min-w-0 items-center gap-3">
      <ProfileAvatar id={user.id} name={user.fullName} photoVersion={user.photoVersion} size={38} />
      <div className="min-w-0">
        <ProfileName
          userId={user.id}
          name={user.fullName}
          seed={{ photoVersion: user.photoVersion, role: user.role }}
          className="block text-[14.5px] font-bold tracking-[-.2px]"
          testId="text-device-profile"
        />
        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-[#60758e]">
          <span>{L.role(user.role)}</span>
          {extra}
          {!user.isActive && <Pill tone="archive_import" testId="pill-device-inactive">{t("dev.inactiveUser")}</Pill>}
        </div>
      </div>
    </div>
  );
}

function Info({ label, children, testId, className }: { label: string; children: ReactNode; testId?: string; className?: string }) {
  return (
    <div className={cn("min-w-0", className)}>
      <div className="sb-label text-[11.5px]">{label}</div>
      <div className="mt-0.5 break-words text-[13.5px] font-semibold leading-[1.45]" data-testid={testId}>{children}</div>
    </div>
  );
}

function Unknown() {
  return <span className="font-medium text-[#8a99aa]">{t("dev.unknown")}</span>;
}

/** What the server could tell about the device at its latest attempt; whatever it could not is said so. */
function DeviceFacts({ device: d }: { device: DeviceEntry }) {
  const kind = [d.deviceKind ? tk("dev.kind", d.deviceKind) : null, d.deviceModel].filter(Boolean).join(" · ");
  const os = nameWithVersion(d.osName, d.osVersion);
  const browser = nameWithVersion(d.browserName, d.browserVersion);
  const place = placeLabel(d.city, d.country);
  return (
    <>
      <Info label={t("dev.code")} testId="text-device-code"><span className="font-mono tracking-[.6px]">{d.deviceCode}</span></Info>
      <Info label={t("dev.ip")} testId="text-device-ip">{d.ip ?? <Unknown />}</Info>
      <Info label={t("dev.place")} testId="text-device-place">{place ?? <span className="font-medium text-[#8a99aa]">{t("dev.placeUnknown")}</span>}</Info>
      <Info label={t("dev.kind")} testId="text-device-kind">{kind || <Unknown />}</Info>
      <Info label={t("dev.os")} testId="text-device-os">{os ?? <Unknown />}</Info>
      <Info label={t("dev.browser")} testId="text-device-browser">{browser ?? <Unknown />}</Info>
    </>
  );
}

/** Shown only when the person chose «Məkanı paylaş»; a map service is asked nothing until the link is followed. */
function Coordinates({ device: d }: { device: DeviceEntry }) {
  if (d.latitude === null || d.longitude === null) return null;
  const accuracy = fmtAccuracy(d.accuracyM);
  return (
    <Info label={t("dev.coords")} testId="text-device-coords" className="sm:col-span-2">
      <span className="font-mono">{fmtCoords(d.latitude, d.longitude)}</span>
      {accuracy !== null && <span className="ml-2 font-medium text-[#60758e]">{t("dev.accuracy", { m: accuracy })}</span>}
      <a
        href={mapUrl(d.latitude, d.longitude)}
        target="_blank"
        rel="noopener noreferrer"
        className="ml-3 inline-flex items-center gap-1 whitespace-nowrap text-[12.5px] font-semibold text-[#1e6fd9] hover:underline"
        data-testid="link-device-map"
      >
        {t("dev.map")}
        <ExternalLink size={11} />
      </a>
    </Info>
  );
}
