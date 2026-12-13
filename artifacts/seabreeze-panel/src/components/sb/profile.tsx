import { lazy, Suspense, useState, type MouseEvent } from "react";
import { Activity, BadgeCheck, ChevronDown, KeyRound, LogOut, Phone, X } from "lucide-react";
import { getGetUserProfileQueryKey, useGetUserProfile, type Role } from "@workspace/api-client-react";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/lib/auth";
import { useLabels } from "@/lib/meta";
import { apiBase } from "@/lib/format";
import { t, tk } from "@/i18n";
import { cn } from "@/lib/utils";
import { btnClass } from "./ui";
import { ChangePasswordDialog } from "./change-password";

const PerformanceDialog = lazy(() => import("./performance-dialog"));

/** The part of an account every signed-in user may see (`GET /users/{id}/profile`). */
export type ProfileSeed = {
  fullName: string;
  position?: string | null;
  phone?: string | null;
  photoVersion?: string | null;
  role?: Role;
  /** Known where the account itself was read (own session, «İstifadəçilər»); the card asks the server otherwise. */
  deviceVerified?: boolean;
};

export function photoUrl(id: number, version: string) {
  return `${apiBase}/users/${id}/photo?v=${encodeURIComponent(version)}`;
}

/**
 * First letters of the first two words, upper-cased by Azerbaijani rules
 * (i → İ). Brackets, digits and other signs are skipped, so an older display
 * name such as «Operator (Excel)» gives «OE», not «O(».
 */
export function initials(name: string) {
  return name
    .split(/\s+/)
    .map((word) => word.match(/\p{L}/u)?.[0] ?? "")
    .filter(Boolean)
    .slice(0, 2)
    .map((letter) => letter.toLocaleUpperCase("az"))
    .join("");
}

/** `+994501234567` → `+994 50 123 45 67`; other countries are shown as stored. */
export function fmtPhone(e164: string) {
  const m = e164.match(/^\+994(\d{2})(\d{3})(\d{2})(\d{2})$/);
  return m ? `+994 ${m[1]} ${m[2]} ${m[3]} ${m[4]}` : e164;
}

const digitsOf = (phone: string) => phone.replace(/\D/g, "");
export const whatsAppUrl = (phone: string) => `https://wa.me/${digitsOf(phone)}`;
export const telUrl = (phone: string) => `tel:+${digitsOf(phone)}`;

/**
 * Opens the WhatsApp chat with the number. A web page cannot ask WhatsApp
 * whether a number is registered, so nothing of the kind is pretended: the
 * dialler is opened instead only in the two cases the browser really reports —
 * the device is offline, or the new window was blocked. For everything else the
 * «Zəng et» button sits next to the number.
 */
export function openWhatsApp(phone: string) {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    window.location.href = telUrl(phone);
    return;
  }
  const w = window.open(whatsAppUrl(phone), "_blank");
  if (!w) {
    window.location.href = telUrl(phone);
    return;
  }
  try {
    w.opener = null;
  } catch {
    /* cross-origin window: nothing to detach */
  }
}

export function ProfileAvatar({ id, name, photoVersion, src, size = 40, className }: { id?: number; name: string; photoVersion?: string | null; src?: string | null; size?: number; className?: string }) {
  const url = src ?? (id !== undefined && photoVersion ? photoUrl(id, photoVersion) : null);
  const [failed, setFailed] = useState<string | null>(null);
  const showImage = !!url && failed !== url;
  return (
    <span
      className={cn("inline-flex shrink-0 select-none items-center justify-center overflow-hidden rounded-full bg-[#d5e2f2] font-bold text-[#30465f]", className)}
      style={{ width: size, height: size, fontSize: Math.max(10, Math.round(size * 0.36)) }}
      data-testid="avatar"
    >
      {showImage ? <img src={url} alt="" draggable={false} className="h-full w-full object-cover" onError={() => setFailed(url)} /> : <span aria-hidden>{initials(name)}</span>}
    </span>
  );
}

/**
 * The blue mark next to a profile's name: «Cihaz təsdiqi» is on for the
 * profile and it has a device that was approved.
 */
export function VerifiedMark({ size = 14, className, testId = "mark-verified" }: { size?: number; className?: string; testId?: string }) {
  const label = t("usr.verified");
  return (
    <span role="img" aria-label={label} title={label} className={cn("inline-flex shrink-0", className)} data-testid={testId}>
      <BadgeCheck size={size} fill="#1e6fd9" stroke="#fcfdff" strokeWidth={2} aria-hidden />
    </span>
  );
}

/** The blue badge with a white check to the left of the signed-in user's name in the side-menu card (only for an account whose device is approved) (like the one on social networks). */
export function AccountBadge({ size = 16, testId = "badge-own-verified" }: { size?: number; testId?: string }) {
  const label = t("profile.badge");
  return (
    <span role="img" aria-label={label} title={label} className="inline-flex shrink-0 items-center" data-testid={testId}>
      <BadgeCheck size={size} fill="#1d9bf0" stroke="#ffffff" strokeWidth={2.2} aria-hidden />
    </span>
  );
}

/**
 * The profile photo shown large, in the middle of the screen, whole (never cropped, original proportions; it only shrinks to fit the
 * screen). The «×» closes it and returns to the profile card underneath.
 */
function PhotoViewer({ url, name, open, onClose }: { url: string; name: string; open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex h-auto w-auto max-w-[96vw] items-center justify-center gap-0 overflow-visible border-0 bg-transparent p-0 shadow-none sm:rounded-none [&>button:last-child]:hidden" data-testid="viewer-profile-photo">
        <DialogTitle className="sr-only">{t("profile.photoTitle")}: {name}</DialogTitle>
        <DialogDescription className="sr-only">{name}</DialogDescription>
        <img src={url} alt={name} draggable={false} className="block max-h-[82dvh] max-w-[96vw] rounded-lg object-contain shadow-2xl" data-testid="img-profile-photo-large" />
        <DialogClose
          aria-label={t("common.close")}
          className="absolute -top-3 right-0 flex h-9 w-9 -translate-y-full items-center justify-center rounded-full bg-white text-[#0b1f3a] shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#b4d2fa] sm:-right-3 sm:-top-3 sm:translate-y-0"
          data-testid="button-profile-photo-close"
        >
          <X size={18} />
        </DialogClose>
      </DialogContent>
    </Dialog>
  );
}

/** Photo, name, position and contact number of one user. Used wherever a user's name is shown. */
export function ProfileCard({ userId, seed, open, onClose }: { userId: number; seed: ProfileSeed; open: boolean; onClose: () => void }) {
  const L = useLabels();
  const q = useGetUserProfile(userId, { query: { queryKey: getGetUserProfileQueryKey(userId), enabled: open, staleTime: 30_000, retry: false } });
  const p = q.data;
  const name = p?.fullName ?? seed.fullName;
  const position = p ? p.position : seed.position ?? null;
  const role = p?.role ?? seed.role;
  const phone = p ? p.phone : seed.phone ?? null;
  const photoVersion = p ? p.photoVersion : seed.photoVersion ?? null;
  const verified = p ? p.deviceVerified : seed.deviceVerified === true;
  const known = !!p || seed.phone !== undefined;
  const roleLabel = role ? L.role(role) : "";
  const [photoOpen, setPhotoOpen] = useState(false);
  const photo = photoVersion ? photoUrl(userId, photoVersion) : null;

  const onNumber = (e: MouseEvent, number: string) => {
    e.preventDefault();
    openWhatsApp(number);
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-[360px] gap-0 border-[#dce5ef] bg-[#fcfdff] p-0 text-[#0b1f3a] sm:rounded-xl" data-testid="card-profile">
        <div className="flex items-center gap-3.5 px-5 pb-4 pt-5">
          {photo ? (
            <button type="button" onClick={() => setPhotoOpen(true)} aria-label={t("profile.photoOpen")} aria-haspopup="dialog"
              className="shrink-0 cursor-zoom-in rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#b4d2fa]" data-testid="button-profile-photo">
              <ProfileAvatar id={userId} name={name} photoVersion={photoVersion} size={72} />
            </button>
          ) : <ProfileAvatar id={userId} name={name} photoVersion={photoVersion} size={72} />}
          <div className="min-w-0 flex-1 pr-5">
            <DialogTitle className="break-words text-[18px] font-bold leading-5 tracking-[-.3px]">
              <span data-testid="text-profile-name">{name}</span>
              {verified && <VerifiedMark size={16} className="ml-1.5 align-[-3px]" testId="mark-profile-verified" />}
            </DialogTitle>
            <DialogDescription className="mt-1 break-words text-[13px] leading-4 text-[#4f6680]" data-testid="text-profile-position">
              {position ?? roleLabel}
            </DialogDescription>
            {position && roleLabel && <div className="mt-0.5 text-[12px] text-[#7a8da4]" data-testid="text-profile-role">{roleLabel}</div>}
          </div>
        </div>
        <div className="border-t border-[#e3eaf3] px-5 py-4">
          <div className="sb-label mb-1.5 text-[11.5px]">{t("profile.phone")}</div>
          {!known && q.isLoading ? (
            <Skeleton className="h-8 w-full bg-[#e8eef6]" />
          ) : !known && q.isError ? (
            <p className="text-[12.5px] text-[#7a8da4]" data-testid="text-profile-unavailable">{t("profile.unavailable")}</p>
          ) : phone ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <a
                href={whatsAppUrl(phone)}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => onNumber(e, phone)}
                aria-label={t("profile.whatsapp", { phone: fmtPhone(phone) })}
                className="inline-flex min-w-0 items-center gap-2 rounded-md py-1 text-[16px] font-semibold tracking-[.2px] text-[#0b1f3a] underline-offset-2 hover:text-[#1763c5] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#b4d2fa]"
                data-testid="link-profile-whatsapp"
              >
                <img src={`${import.meta.env.BASE_URL}images/whatsapp.svg`} width={16} height={16} alt="" className="shrink-0" />
                <span className="truncate">{fmtPhone(phone)}</span>
              </a>
              <a href={telUrl(phone)} className={btnClass("default")} data-testid="link-profile-call">
                <Phone size={13} />
                {t("profile.call")}
              </a>
            </div>
          ) : (
            <p className="text-[12.5px] text-[#7a8da4]" data-testid="text-profile-no-phone">{t("profile.noPhone")}</p>
          )}
        </div>
      </DialogContent>
      {photo && <PhotoViewer url={photo} name={name} open={photoOpen} onClose={() => setPhotoOpen(false)} />}
    </Dialog>
  );
}

/** A user's name that opens the profile card. Without an account behind the name it stays plain text. */
export function ProfileName({ userId, name, seed, className, testId }: { userId: number | null | undefined; name: string; seed?: Omit<ProfileSeed, "fullName">; className?: string; testId?: string }) {
  const [open, setOpen] = useState(false);
  if (!userId) return <span className={className} data-testid={testId}>{name}</span>;
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={(e) => { e.stopPropagation(); setOpen(true); }}
        className={cn("max-w-full truncate rounded-sm text-left underline-offset-2 hover:text-[#1763c5] hover:underline focus-visible:underline focus-visible:outline-none", className)}
        data-testid={testId}
      >
        {name}
      </button>
      {open && <ProfileCard userId={userId} seed={{ ...seed, fullName: name }} open onClose={() => setOpen(false)} />}
    </>
  );
}

/**
 * The signed-in user under the logo: round photo on the left, name and surname
 * on the first line, position on the second (the role name until a position is
 * filled in). The name opens the profile card; in the sidebars the arrow opens
 * the account menu.
 */
export function OwnProfileBlock({ withMenu = true, large = false, className }: { withMenu?: boolean; large?: boolean; className?: string }) {
  const { session, logout } = useAuth();
  // All roles are in both dictionaries. Avoid requesting the full set of
  // record field rules just to show a role in every department's sidebar.
  const u = session.user;
  const [cardOpen, setCardOpen] = useState(false);
  const [pwOpen, setPwOpen] = useState(false);
  const [metrics, setMetrics] = useState(false);

  return (
    <div className={cn("flex min-w-0 items-center gap-1", className)} data-testid="block-profile">
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => setCardOpen(true)}
        className={cn("flex min-w-0 items-center rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#b4d2fa]", large ? "gap-3" : "flex-1 gap-2.5")}
        data-testid="button-own-profile"
      >
        {/* The ring is the main blue of the logo's emblem (#007BE3), the same width all round, also on the initials avatar. */}
        <ProfileAvatar id={u.id} name={u.fullName} photoVersion={u.photoVersion} size={large ? 48 : 40} className="box-border border-2 border-solid border-[#007be3]" />
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-1">
            {u.deviceVerified && <AccountBadge size={large ? 19 : 16} />}
            <span className={cn("truncate font-semibold", large ? "text-[16px] leading-5" : "text-[13.5px] leading-4")} data-testid="text-user-name">{u.fullName}</span>
          </span>
          <span className={cn("block truncate text-[#6f8298]", large ? "text-[13px] leading-4" : "mt-0.5 text-[12px] leading-4")} data-testid="text-user-role">{u.position ?? tk("role", u.role)}</span>
        </span>
      </button>
      {withMenu && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" aria-label={t("profile.menu")} className="flex h-8 w-7 shrink-0 items-center justify-center rounded-md text-[#6f8298] hover:bg-[#dfe9f5] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#b4d2fa]" data-testid="button-user-menu">
              <ChevronDown size={15} />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" side="bottom" className="w-[190px] border-[#dce5ef] bg-[#fcfdff] text-[13.5px]">
            <DropdownMenuItem onClick={() => setMetrics(true)} data-testid="menu-performance">
              <Activity size={14} className="mr-2" />
              {t("perf.title")}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => setPwOpen(true)} data-testid="menu-change-password">
              <KeyRound size={14} className="mr-2" />
              {t("nav.changePassword")}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={logout} className="text-[#b0463f]" data-testid="menu-logout">
              <LogOut size={14} className="mr-2" />
              {t("nav.logout")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {cardOpen && (
        <ProfileCard
          userId={u.id}
          seed={{ fullName: u.fullName, position: u.position, phone: u.phone, photoVersion: u.photoVersion, role: u.role, deviceVerified: u.deviceVerified }}
          open
          onClose={() => setCardOpen(false)}
        />
      )}
      {metrics && <Suspense fallback={null}><PerformanceDialog onClose={() => setMetrics(false)} /></Suspense>}
      {withMenu && <ChangePasswordDialog open={pwOpen} onClose={() => setPwOpen(false)} />}
    </div>
  );
}
