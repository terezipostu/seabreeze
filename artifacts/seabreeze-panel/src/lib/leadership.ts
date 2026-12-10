/** Only the two leadership profiles receive leadership-only presentation changes. */
export function isLeadershipRole(role: string): boolean {
  return role === "manager" || role === "top_manager";
}

/** The manager's hidden interface sections do not change API permissions.
 * Top managers, administrators and all other roles keep their existing menus. */
export function isManagerHiddenSection(role: string, department: "scale" | "hauling", href: string): boolean {
  if (role !== "manager") return false;
  const paths = department === "scale" ? ["/vehicles", "/archive-documents"] : ["/dasinma/podratci", "/dasinma/podratci/setirler"];
  return paths.includes(href.replace(/\/$/, ""));
}
