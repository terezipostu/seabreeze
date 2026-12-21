import { writing } from "@/components/sb/writing-assist";
import { WindowedRows } from "@/components/sb/windowed-body";
import { refreshNavigation } from "@/lib/scale-navigation";
import { useRef, useState, type ChangeEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ImagePlus, KeyRound, Pencil, Plus, Power, Trash2, UserCog } from "lucide-react";
import {
  getCountDeviceRequestsQueryKey,
  getGetMeQueryKey,
  getGetUserProfileQueryKey,
  getListDevicesQueryKey,
  getListUserBotNumbersQueryKey,
  getListUsersQueryKey,
  useCreateUser,
  useDeleteUserPhoto,
  useListUserBotNumbers,
  useListUsers,
  useSetUserPhoto,
  useUpdateUser,
  type Role,
  type User,
  type UserUpdate,
} from "@workspace/api-client-react";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/lib/auth";
import { FIELD_ROLES, FIELD_ROLE_KIND, ROLES, useLabels } from "@/lib/meta";
import { apiErrorField, apiErrorMessage, fmtDT } from "@/lib/format";
import { resizeProfilePhoto } from "@/lib/photo";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { Switch } from "@/components/ui/switch";
import { Btn, EmptyState, ErrorState, Field, FormError, Input, Modal, ModalFooter, Page, Pill, SkeletonRows } from "@/components/sb/ui";
import { ProfileAvatar, ProfileName, VerifiedMark, fmtPhone } from "@/components/sb/profile";

/**
 * A change to an account may end its sessions and clear its devices (the
 * «Cihaz təsdiqi» switch, deactivation), so the device screens and the number
 * in the menu are asked again together with the list of accounts.
 */
function invalidateAccounts(qc: ReturnType<typeof useQueryClient>) {
  qc.invalidateQueries({ queryKey: getListUsersQueryKey() });
  refreshNavigation(qc);
  for (const key of [getListDevicesQueryKey(), getCountDeviceRequestsQueryKey()]) qc.invalidateQueries({ queryKey: [key[0]] });
}

export default function Users() {
  const L = useLabels();
  const { session, can } = useAuth();
  const canResetPassword = can("users.manage") && (session.user.role === "admin" || session.user.role === "super_admin");
  const qc = useQueryClient();
  const { toast } = useToast();
  const q = useListUsers({ query: { queryKey: getListUsersQueryKey() } });
  const update = useUpdateUser();
  const [edit, setEdit] = useState<User | "new" | null>(null);
  const [pw, setPw] = useState<User | null>(null);

  const toggle = (u: User) =>
    update.mutate({ id: u.id, data: { isActive: !u.isActive } }, {
      onSuccess: () => { invalidateAccounts(qc); toast({ title: t("common.saved") }); },
      onError: (e) => toast({ title: apiErrorMessage(e), variant: "destructive" }),
    });

  return (
    <Page title={t("usr.title")} sub={t("usr.sub")} actions={<Btn variant="primary" onClick={() => setEdit("new")} testId="button-add-user"><Plus size={13} />{t("usr.add")}</Btn>}>
      <section className="sb-card overflow-hidden">
        {q.isLoading ? <SkeletonRows /> : q.isError ? <ErrorState onRetry={() => q.refetch()} /> : !q.data?.length ? <EmptyState title={t("common.empty")} icon={<UserCog size={20} />} /> : (
          <div className="overflow-x-auto">
            <table className="sb-table w-full">
              <thead><tr>{[t("usr.fullName"), t("usr.username"), t("usr.role"), t("usr.device"), t("common.status"), t("usr.lastLogin"), ""].map((h, i) => <th key={i} className="px-4 py-2.5">{h}</th>)}</tr></thead>
              <WindowedRows columns={7} items={q.data}>
                {(u) => (
                  <tr key={u.id} className={cn(!u.isActive && "opacity-60")} data-testid={`row-user-${u.id}`}>
                    <td className="px-4 py-2">
                      <div className="flex min-w-[170px] items-center gap-2.5">
                        <ProfileAvatar id={u.id} name={u.fullName} photoVersion={u.photoVersion} size={30} />
                        <div className="min-w-0">
                          <div className="flex min-w-0 items-center gap-1">
                            <ProfileName
                              userId={u.id}
                              name={u.fullName}
                              seed={{ position: u.position, phone: u.phone, photoVersion: u.photoVersion, role: u.role, deviceVerified: u.deviceVerified }}
                              className="min-w-0 font-semibold"
                              testId={`button-user-profile-${u.id}`}
                            />
                            {u.deviceVerified && <VerifiedMark testId={`mark-verified-${u.id}`} />}
                          </div>
                          {u.position && <div className="truncate text-[11.5px] text-[#7a8da4]" data-testid={`text-user-position-${u.id}`}>{u.position}</div>}
                        </div>
                      </div>
                    </td>
                    <td className="px-4"><code className="text-[12px]">{u.username}</code></td>
                    <td className="px-4">
                      {L.role(u.role)}
                      {u.botNumberName && <div className="text-[11.5px] text-[#7a8da4]" data-testid={`text-user-bot-${u.id}`}>{u.botNumberName}</div>}
                    </td>
                    <td className="px-4" data-testid={`text-user-device-${u.id}`}>
                      {u.deviceApproval ? <Pill tone="onsite">{t("usr.deviceCol.on")}</Pill> : <span className="text-[#9aa9ba]">{t("common.dash")}</span>}
                    </td>
                    <td className="px-4"><Pill tone={u.isActive ? "active" : "archive_import"}>{u.isActive ? t("common.active") : t("common.inactive")}</Pill></td>
                    <td className="px-4 text-[#657990]">{fmtDT(u.lastLoginAt)}</td>
                    <td className="px-4 text-right">
                      <div className="flex justify-end gap-1">
                        <Btn variant="ghost" className="h-7 px-2" title={t("common.edit")} onClick={() => setEdit(u)} testId={`button-edit-user-${u.id}`}><Pencil size={12} /></Btn>
                        {canResetPassword && <Btn variant="ghost" className="h-7 px-2" title={t("usr.resetPw")} onClick={() => setPw(u)} testId={`button-reset-pw-${u.id}`}><KeyRound size={12} /></Btn>}
                        {u.id !== session.user.id && <Btn variant="ghost" className="h-7 px-2" title={u.isActive ? t("common.deactivate") : t("common.activate")} onClick={() => toggle(u)} testId={`button-toggle-user-${u.id}`}><Power size={12} /></Btn>}
                      </div>
                    </td>
                  </tr>
                )}
              </WindowedRows>
            </table>
          </div>
        )}
      </section>
      {edit && <UserDialog user={edit === "new" ? null : edit} onClose={() => setEdit(null)} />}
      {canResetPassword && pw && <ResetDialog user={pw} onClose={() => setPw(null)} />}
    </Page>
  );
}

/** What happens to the photo when the form is saved. Nothing is uploaded before that. */
type PhotoChange = { kind: "keep" } | { kind: "new"; dataUrl: string } | { kind: "remove" };
type FieldErrors = { name?: string; phone?: string; photo?: string; deviceApproval?: string; botNumberId?: string };

function UserDialog({ user, onClose }: { user: User | null; onClose: () => void }) {
  const L = useLabels();
  const { session } = useAuth();
  const qc = useQueryClient();
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const initialPhone = user?.phone ? fmtPhone(user.phone) : "";
  const [username, setUsername] = useState(user?.username ?? "");
  const [firstName, setFirstName] = useState(user?.firstName ?? "");
  const [lastName, setLastName] = useState(user?.lastName ?? "");
  const [position, setPosition] = useState(user?.position ?? "");
  const [phone, setPhone] = useState(initialPhone);
  const [role, setRole] = useState<Role>(user?.role ?? "op_1c");
  const [botNumberId, setBotNumberId] = useState<number | null>(user?.botNumberId ?? null);
  const [password, setPassword] = useState("");
  const [deviceApproval, setDeviceApproval] = useState(user?.deviceApproval ?? false);
  const [photo, setPhoto] = useState<PhotoChange>({ kind: "keep" });
  const [err, setErr] = useState<string | null>(null);
  const [fieldErr, setFieldErr] = useState<FieldErrors>({});
  const [busy, setBusy] = useState(false);
  const fieldRole = (FIELD_ROLES as readonly string[]).includes(role);
  const numbers = useListUserBotNumbers({ query: { queryKey: getListUserBotNumbersQueryKey(), enabled: fieldRole } });
  // Only an active number of the role's own kind that no other account uses.
  const wantedKind = fieldRole ? FIELD_ROLE_KIND[role as keyof typeof FIELD_ROLE_KIND] : null;
  const pickable = (numbers.data ?? []).filter((n) => n.kind === wantedKind && (n.isActive || n.id === user?.botNumberId) && (n.linkedUserId === null || n.linkedUserId === user?.id));
  const create = useCreateUser();
  const update = useUpdateUser();
  const setUserPhoto = useSetUserPhoto();
  const deleteUserPhoto = useDeleteUserPhoto();

  // An account created before names were split keeps its old display name until both parts are filled in.
  const legacy = !!user && (!user.firstName || !user.lastName);
  const typedName = [firstName.trim(), lastName.trim()].filter(Boolean).join(" ");
  const previewName = typedName || user?.fullName || "";
  const storedPhoto = photo.kind === "keep" ? user?.photoVersion ?? null : null;
  const hasPhoto = photo.kind === "new" || !!storedPhoto;

  // A Super Admin account is never bound to devices: the switch does not exist for that role.
  const bindable = role !== "super_admin";
  const own = !!user && user.id === session.user.id;
  const deviceHint = !user
    ? t(deviceApproval ? "usr.deviceOnNew" : "usr.deviceOff")
    : deviceApproval === user.deviceApproval
      ? t(deviceApproval ? "usr.deviceOn" : "usr.deviceOff")
      : deviceApproval
        ? t(own ? "usr.deviceTurnOnSelf" : "usr.deviceTurnOn")
        : t("usr.deviceTurnOff");

  const refresh = (id: number) => {
    invalidateAccounts(qc);
    qc.invalidateQueries({ queryKey: getGetUserProfileQueryKey(id) });
    if (id === session.user.id) qc.invalidateQueries({ queryKey: getGetMeQueryKey() });
  };

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const dataUrl = await resizeProfilePhoto(file);
      setPhoto({ kind: "new", dataUrl });
      setFieldErr((f) => ({ ...f, photo: undefined }));
    } catch {
      setFieldErr((f) => ({ ...f, photo: t("usr.photoBad") }));
    }
  };

  const removePhoto = () => {
    setPhoto(user?.photoVersion ? { kind: "remove" } : { kind: "keep" });
    setFieldErr((f) => ({ ...f, photo: undefined }));
  };

  const submit = async () => {
    if (busy) return;
    setErr(null);
    setFieldErr({});
    const fn = firstName.trim();
    const ln = lastName.trim();
    const nameGiven = fn !== "" || ln !== "";
    if ((!legacy || nameGiven) && (!fn || !ln)) return setFieldErr({ name: t("usr.nameBoth") });
    if (!user) {
      if (username.trim().length < 3) return setErr(t("usr.usernameMin"));
      if (password.length < 6) return setErr(t("pw.min"));
    }
    if (fieldRole && role !== "site_storekeeper" && botNumberId === null) return setFieldErr({ botNumberId: t("usr.botNumberPick") });
    const positionValue = position.trim() || null;
    const phoneValue = phone.trim() || null;

    setBusy(true);
    try {
      let saved: User;
      let sent = false;
      // Turning «Cihaz təsdiqi» on for one's own account ends this very session, so it is sent last, on its own.
      let ownGate = false;
      try {
        if (user) {
          // Only what was really changed is sent, so the journal names exactly that.
          const data: UserUpdate = {};
          if (nameGiven && (fn !== user.firstName || ln !== user.lastName)) {
            data.firstName = fn;
            data.lastName = ln;
          }
          if (positionValue !== user.position) data.position = positionValue;
          if (phone.trim() !== initialPhone) data.phone = phoneValue;
          if (role !== user.role) data.role = role;
          if ((fieldRole ? botNumberId : null) !== user.botNumberId) data.botNumberId = fieldRole ? botNumberId : null;
          if (bindable && deviceApproval !== user.deviceApproval) {
            if (own && deviceApproval) ownGate = true;
            else data.deviceApproval = deviceApproval;
          }
          sent = Object.keys(data).length > 0;
          saved = sent ? await update.mutateAsync({ id: user.id, data }) : user;
        } else {
          saved = await create.mutateAsync({ data: { username: username.trim(), password, firstName: fn, lastName: ln, position: positionValue, phone: phoneValue, role, botNumberId: fieldRole ? botNumberId : null, deviceApproval: bindable && deviceApproval } });
          sent = true;
        }
      } catch (e) {
        const field = apiErrorField(e);
        if (field === "name" || field === "phone" || field === "deviceApproval" || field === "botNumberId") setFieldErr({ [field]: apiErrorMessage(e) });
        else setErr(apiErrorMessage(e));
        return;
      }

      try {
        if (photo.kind === "new") {
          saved = await setUserPhoto.mutateAsync({ id: saved.id, data: { dataUrl: photo.dataUrl } });
          sent = true;
        } else if (photo.kind === "remove" && saved.photoVersion) {
          saved = await deleteUserPhoto.mutateAsync({ id: saved.id });
          sent = true;
        }
      } catch (e) {
        refresh(saved.id);
        if (user) {
          // The other fields are saved; the form stays open so another picture can be tried.
          setFieldErr({ photo: apiErrorMessage(e) });
          return;
        }
        // The new account exists now — the photo can be added from its edit form.
        toast({ title: t("usr.photoFailed"), description: apiErrorMessage(e), variant: "destructive" });
        onClose();
        return;
      }

      if (ownGate) {
        try {
          saved = await update.mutateAsync({ id: saved.id, data: { deviceApproval: true } });
          sent = true;
        } catch (e) {
          // Everything else is saved; the form stays open with the reason at the switch.
          refresh(saved.id);
          if (apiErrorField(e) === "deviceApproval") setFieldErr({ deviceApproval: apiErrorMessage(e) });
          else setErr(apiErrorMessage(e));
          return;
        }
      }

      if (sent) {
        refresh(saved.id);
        toast({ title: user ? t("common.saved") : t("usr.created") });
      }
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={user ? t("usr.editTitle") : t("usr.add")}>
      <form onSubmit={(e) => { e.preventDefault(); void submit(); }} className="space-y-3" noValidate>
        <div>
          <span className="sb-label mb-1.5 block">{t("usr.photo")}</span>
          <div className="flex items-center gap-3">
            <ProfileAvatar id={user?.id} name={previewName} photoVersion={storedPhoto} src={photo.kind === "new" ? photo.dataUrl : null} size={64} />
            <div className="min-w-0">
              <div className="flex flex-wrap gap-2">
                <Btn onClick={() => fileRef.current?.click()} testId="button-user-photo-choose"><ImagePlus size={13} />{hasPhoto ? t("usr.photoChange") : t("usr.photoChoose")}</Btn>
                {hasPhoto && <Btn variant="ghost" onClick={removePhoto} testId="button-user-photo-remove"><Trash2 size={13} />{t("usr.photoRemove")}</Btn>}
              </div>
              {fieldErr.photo
                ? <p className="mt-1.5 text-[11.5px] text-[#b6463f]" data-testid="error-user-photo">{fieldErr.photo}</p>
                : <p className="mt-1.5 text-[11.5px] text-[#7a8da4]">{t("usr.photoHint")}</p>}
            </div>
            <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={onFile} tabIndex={-1} aria-hidden data-testid="input-user-photo" />
          </div>
        </div>

        <Field label={t("usr.username")} required><Input value={username} onChange={(e) => setUsername(e.target.value)} readOnly={!!user} autoFocus={!user} autoComplete="off" data-writing-off="" data-testid="input-user-username" /></Field>

        {legacy && user && (
          <p className="rounded-md border border-[#d6e3f3] bg-[#f1f6fd] px-3 py-2 text-[12px] leading-4 text-[#3e5674]" data-testid="text-user-legacy-name">
            {t("usr.legacyName", { name: user.fullName })}
          </p>
        )}
        <div>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t("usr.firstName")} required={!legacy}><Input value={firstName} onChange={(e) => setFirstName(e.target.value)} maxLength={60} autoFocus={!!user} aria-invalid={!!fieldErr.name} {...writing("person")} data-testid="input-user-firstname" /></Field>
            <Field label={t("usr.lastName")} required={!legacy}><Input value={lastName} onChange={(e) => setLastName(e.target.value)} maxLength={60} aria-invalid={!!fieldErr.name} {...writing("person")} data-testid="input-user-lastname" /></Field>
          </div>
          {fieldErr.name && <p className="mt-1 text-[11.5px] text-[#b6463f]" data-testid="error-user-name">{fieldErr.name}</p>}
        </div>
        <Field label={t("usr.position")}><Input value={position} onChange={(e) => setPosition(e.target.value)} maxLength={80} {...writing("text")} data-testid="input-user-position" /></Field>
        <Field label={t("usr.phone")} error={fieldErr.phone} hint={t("usr.phoneHint")}>
          <Input type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={32} autoComplete="off" aria-invalid={!!fieldErr.phone} data-testid="input-user-phone" />
        </Field>
        <Field label={t("usr.role")} required>
          <select value={role} onChange={(e) => { setRole(e.target.value as Role); setBotNumberId(null); setFieldErr((f) => ({ ...f, botNumberId: undefined })); }} className="sb-input" data-testid="select-user-role">
            {ROLES.map((r) => <option key={r} value={r}>{L.role(r)}</option>)}
          </select>
        </Field>
        {fieldRole && (
          <Field label={t("usr.botNumber")} required={role !== "site_storekeeper"} error={fieldErr.botNumberId} hint={role === "site_storekeeper" ? t("usr.botNumberOptional") : pickable.length || numbers.isLoading ? t("usr.botNumberHint") : t("usr.botNumberNone")}>
            <select value={botNumberId ?? ""} onChange={(e) => { setBotNumberId(e.target.value ? Number(e.target.value) : null); setFieldErr((f) => ({ ...f, botNumberId: undefined })); }} className="sb-input" data-testid="select-user-bot-number">
              <option value="">{t("usr.botNumberPick")}</option>
              {pickable.map((n) => <option key={n.id} value={n.id}>{n.name} · {n.position} · {n.phone}</option>)}
            </select>
          </Field>
        )}
        {!user && <Field label={t("usr.password")} required hint={t("pw.min")}><Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" data-testid="input-user-password" /></Field>}
        <div data-testid="block-user-device">
          <span className="sb-label mb-1.5 block" id="user-device-label">{t("usr.device")}</span>
          {bindable ? (
            <div className="flex items-start gap-3 rounded-md border border-[#dce5ef] bg-[#f7f9fc] px-3 py-2.5">
              <Switch
                checked={deviceApproval}
                onCheckedChange={(on) => { setDeviceApproval(on); setFieldErr((f) => ({ ...f, deviceApproval: undefined })); }}
                aria-labelledby="user-device-label"
                aria-describedby="user-device-hint"
                className="mt-px data-[state=checked]:bg-[#1e6fd9] data-[state=unchecked]:bg-[#c5d2e1]"
                data-testid="switch-user-device"
              />
              <p id="user-device-hint" className="min-w-0 text-[12px] leading-4 text-[#4f6680]" data-testid="text-user-device-hint">{deviceHint}</p>
            </div>
          ) : (
            <p className="rounded-md border border-[#dce5ef] bg-[#f7f9fc] px-3 py-2 text-[12px] leading-4 text-[#4f6680]" data-testid="text-user-device-super">{t("usr.deviceSuper")}</p>
          )}
          {fieldErr.deviceApproval && <p className="mt-1 text-[11.5px] text-[#b6463f]" data-testid="error-user-device">{fieldErr.deviceApproval}</p>}
        </div>
        <FormError message={err} />
        <ModalFooter>
          <Btn onClick={onClose}>{t("common.cancel")}</Btn>
          <Btn type="submit" variant="primary" disabled={busy} testId="button-save-user">{t("common.save")}</Btn>
        </ModalFooter>
      </form>
    </Modal>
  );
}

function ResetDialog({ user, onClose }: { user: User; onClose: () => void }) {
  const { toast } = useToast();
  const [password, setPassword] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const m = useUpdateUser();
  const submit = () => {
    if (password.length < 6) return setErr(t("pw.min"));
    m.mutate({ id: user.id, data: { password } }, { onSuccess: () => { toast({ title: t("pw.done") }); onClose(); }, onError: (e) => setErr(apiErrorMessage(e)) });
  };
  return (
    <Modal open onClose={onClose} title={t("usr.resetPw")} description={`${user.fullName} · ${user.username}`}>
      <form onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <Field label={t("usr.newPw")} required><Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus data-testid="input-reset-password" /></Field>
        <FormError message={err} />
        <ModalFooter>
          <Btn onClick={onClose}>{t("common.cancel")}</Btn>
          <Btn type="submit" variant="primary" disabled={m.isPending} testId="button-confirm-reset">{t("common.save")}</Btn>
        </ModalFooter>
      </form>
    </Modal>
  );
}
