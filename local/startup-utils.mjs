import net from "node:net";
import path from "node:path";

export function parsePort(raw) {
  if (!/^\d+$/.test(String(raw))) throw new Error("Port tam rəqəm olmalıdır.");
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Port 1–65535 arasında olmalıdır.");
  return port;
}

// A preflight check, not a reservation: another process could bind after close.
export function checkPort(port) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", err => {
      reject(new Error(err.code === "EADDRINUSE" ? "Port " + port + " artıq istifadə olunur." : "Port " + port + " yoxlanmadı (" + err.code + ")."));
    });
    server.listen({ port, exclusive: true }, () => server.close(err => err ? reject(err) : resolve()));
  });
}

export function resolvePnpm(platform, entry, node, exists) {
  const paths = platform === "win32" ? path.win32 : path.posix;
  if (entry && paths.isAbsolute(entry) && exists(entry)) {
    const name = paths.basename(entry).toLowerCase();
    if (/^pnpm\.(?:cjs|mjs|js)$/.test(name)) return { command: node, prefix: [entry] };
    if (platform === "win32" && name === "pnpm.exe") return { command: entry, prefix: [] };
    if (platform !== "win32" && name === "pnpm") return { command: entry, prefix: [] };
    if (platform === "win32" && name === "pnpm.cmd") {
      const dir = paths.dirname(entry);
      const candidates = [paths.join(dir, "pnpm.exe"), paths.join(dir, "node_modules", "pnpm", "bin", "pnpm.cjs")];
      for (const candidate of candidates) {
        if (exists(candidate)) return candidate.endsWith(".exe") ? { command: candidate, prefix: [] } : { command: node, prefix: [candidate] };
      }
    }
  }
  if (platform !== "win32") return { command: "pnpm", prefix: [] };
  // Standard npm global shim / standalone installation. Do not invoke cmd.exe or interpolate arguments.
  const dirs = (process.env.PATH ?? "").split(";").map(v => v.replace(/^"|"$/g, "")).filter(v => paths.isAbsolute(v));
  for (const dir of dirs) {
    for (const candidate of [paths.join(dir, "pnpm.exe"), paths.join(dir, "node_modules", "pnpm", "bin", "pnpm.cjs")]) {
      if (exists(candidate)) return candidate.endsWith(".exe") ? { command: candidate, prefix: [] } : { command: node, prefix: [candidate] };
    }
  }
  throw new Error("pnpm icra faylı tapılmadı. Layihəni pnpm local:dev əmri ilə başladın; problem qalarsa pnpm quraşdırılmasını yoxlayın.");
}
