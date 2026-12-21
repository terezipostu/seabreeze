import type { User } from "@workspace/db";

/** Only the two administrative profiles may create historical records
 * or download the server's PDF. A permission to print alone isn't enough. */
export function recordAdmin(user: Pick<User, "role">): boolean {
  return user.role === "admin" || user.role === "super_admin";
}
