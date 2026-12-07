/** Only the two leadership profiles receive leadership-only presentation changes. */
export function isLeadershipRole(role: string): boolean {
  return role === "manager" || role === "top_manager";
}
