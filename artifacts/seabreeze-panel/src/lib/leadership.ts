/** Only the two leadership profiles receive leadership-only presentation changes. */
export function isLeadershipRole(role: string): boolean {
  return role === "manager" || role === "top_manager";
}

/** Hide the specified interface sections for both leadership profiles only.
 * API permissions and all other roles' menus stay unchanged. */
export function isLeadershipHiddenSection(role: string, department: "scale" | "hauling", href: string): boolean {
  if (!isLeadershipRole(role)) return false;
  const paths = department === "scale" ? ["/vehicles", "/archive-documents"] : ["/dasinma/podratci", "/dasinma/podratci/setirler"];
  return paths.includes(href.replace(/\/$/, ""));
}
