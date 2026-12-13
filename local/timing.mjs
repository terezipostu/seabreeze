import { createRequire } from "node:module";

// A single, short-lived local probe. Do not pass .env credentials to the
// static server, log driver errors, or wait for the probe to open the panel.
function connectToDatabase(connectionString) {
  const { Client } = createRequire(new URL("../lib/db/package.json", import.meta.url))("pg");
  return new Client({ connectionString, connectionTimeoutMillis: 5000, query_timeout: 3000,
    application_name: "seabreeze-local-timing" });
}

export async function measureDatabase(url, create = connectToDatabase, now = () => performance.now()) {
  const client = create(url);
  // A dropped connection can also emit an asynchronous error between queries.
  client.on("error", () => {});
  try {
    await client.connect();
    await client.query("select 1");
    const samples = [];
    for (let i = 0; i < 3; i++) {
      const start = now();
      await client.query("select 1");
      samples.push(now() - start);
    }
    return samples.sort((a, b) => a - b)[1].toFixed(1);
  } finally {
    await client.end();
  }
}

// Print at most three successful samples per screen and process. Use fixed
// names only. Never include request URLs, filters, account data or cookies.
const labels = new Map([
  ["/api/healthz", "Bağlantı"], ["/api/notices/current", "Bildirişlər"],
  ["/api/hauling/status", "Daşınma statusu"], ["/api/hauling/match-reviews/count", "Yoxlama sayı"],
  ["/api/auth/me", "Sessiya"], ["/api/auth/login", "Giriş"],
  ["/api/dashboard/navigation", "Tərəzi menyusu"], ["/api/correction-requests", "Düzəlişlər"],
  ["/api/dashboard/summary", "Tərəzi"], ["/api/dashboard/shift", "Növbə"],
  ["/api/records", "Qeydlər"], ["/api/records/on-site", "Ərazidə"],
  ["/api/hauling/dashboard", "Daşınma"], ["/api/hauling/receipts", "Çeklər"],
  ["/api/cargo/overview", "Mərkəzi Anbar"], ["/api/warehouse/requests", "Anbar müraciətləri"],
  ["/api/vehicles", "Nəqliyyat vasitələri"], ["/api/drivers", "Sürücülər"],
  ["/api/users", "İstifadəçilər"], ["/api/users/bot-numbers", "Bot nömrələri"],
  ["/api/activity", "Jurnal"],
  ["/api/reports/daily", "Gündəlik icmal"], ["/api/reports/scale", "Tərəzi hesabatı"],
  ["/api/reports/tv", "TV ekranı"], ["/api/bot/signatories", "İmza siyahısı"],
]);

export function localTimings(write = console.log) {
  const counts = new Map();
  return (path, response, method = "GET") => {
    if (method !== "GET" && !(method === "POST" && path === "/api/auth/login")) return;
    const name = labels.get(path);
    if (!name || counts.get(name) >= 3) return;
    const start = performance.now();
    response.once("finish", () => {
      const n = counts.get(name) ?? 0;
      if (n >= 3 || response.statusCode < 200 || response.statusCode >= 300) return;
      counts.set(name, n + 1);
      write(`[Sürət] ${name} API — ${Math.round(performance.now() - start)} ms`);
    });
  };
}

// Only recognise the documented pooler host format. Never display the full
// connection string or derive a region from a project name, IP or username.
export function databaseRegion(url) {
  try {
    const { protocol, hostname } = new URL(url);
    if (protocol !== "postgres:" && protocol !== "postgresql:") return;
    return /^aws-\d+-([a-z]{2}(?:-[a-z]+){1,2}-\d+)\.pooler\.supabase\.com$/.exec(hostname)?.[1];
  } catch { return; }
}
