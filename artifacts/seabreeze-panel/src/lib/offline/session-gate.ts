/**
 * Who this tab may send for.
 *
 * The tabs of one browser share one session, but each tab only knows who was
 * signed in the last time it asked. When another tab signs the operator out
 * and somebody else in, this tab still shows the first operator — and what it
 * sends would arrive under the second one's session. So:
 *
 * - the tab that signs somebody in or out tells the others, and each of them
 *   stops sending (`doubt`) until the server has told it who is signed in now
 *   (`confirm`);
 * - the server is the last word all the same: every operation carries the
 *   account that made it and is refused under another session, and that
 *   refusal puts the tab in doubt too.
 *
 * Operations can still be made while in doubt — they are written down under
 * the user this screen shows, and wait.
 */
export type SessionUser = { id: number; fullName: string; createsScaleRecords: boolean };

export class SessionGate {
  private user: SessionUser | null = null;
  private doubted = false;

  /** What this tab's own screen says: the signed-in user, or nobody. Does not end a doubt — only the server's answer does. */
  set(user: SessionUser | null): void {
    this.user = user;
  }

  /** The user this screen shows; new operations are written down under this name. */
  shown(): SessionUser | null {
    return this.user;
  }

  /** The user whose operations may be sent right now; nobody while it is not certain who is signed in. */
  sender(): SessionUser | null {
    return this.doubted ? null : this.user;
  }

  /** Something says the session may have changed hands: nothing is sent until `confirm`. */
  doubt(): void {
    this.doubted = true;
  }

  inDoubt(): boolean {
    return this.doubted;
  }

  /**
   * The server said who is signed in (`null` — nobody). When that is not the
   * user this screen shows, the tab sends for nobody until its screen has
   * caught up and says so with `set`.
   */
  confirm(signedInId: number | null): void {
    if (this.user && this.user.id !== signedInId) this.user = null;
    this.doubted = false;
  }
}
