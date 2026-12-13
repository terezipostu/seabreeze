// Run from a candidate API host with a test database URL in its environment.
// Never start the application, scheduler, migrations, or a public listener.
import { databaseRegion, measureDatabase } from "./timing.mjs";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL mühit dəyişəni təyin edilməyib.");
  process.exitCode = 1;
} else {
  try {
    const region = databaseRegion(url);
    const ms = await measureDatabase(url);
    if (region) console.log(`[Sürət] Baza regionu — ${region}`);
    console.log(`[Sürət] Baza — ${ms} ms (3 sadə sorğunun medianı)`);
  } catch {
    console.error("Baza bağlantısını ölçmək alınmadı.");
    process.exitCode = 1;
  }
}
