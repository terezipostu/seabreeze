import { ensureAliases } from "./lib/catalog-aliases";
import express, { type Express, type ErrorRequestHandler } from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import pinoHttp from "pino-http";
import router from "./routes";
import { logger } from "./lib/logger";
import { dashboardSnapshot } from "./routes/dashboard-snapshot";
import { registrationRead } from "./routes/registration-read";
import { attachUser } from "./lib/auth";
import { corsOptions } from "./lib/cors";
import { answerInLanguage, requestLanguage } from "./lib/i18n/response";
import botWebhookRouter from "./routes/bot-webhook";

const sessionSecret = process.env["SESSION_SECRET"];
if (!sessionSecret) {
  throw new Error("SESSION_SECRET environment variable is required but was not provided.");
}

const app: Express = express();

// Do not advertise the server framework; prevent MIME type sniffing on API responses.
app.disable("x-powered-by");
app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  next();
});

app.set("trust proxy", 1);
app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          // A bot form or PDF URL contains a bearer capability in the path.
          url: req.url?.split("?")[0]?.replace(/^(\/api\/bot\/(?:form|pdf))\/.*/i, "$1/[redacted]"),
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
app.use(cors(corsOptions()));
// Only the isolated stage bootstrap sets this flag, after verifying its DB.
// Reserve HTTP 401 for the proxy's Basic challenge. An app session rejection
// must not invalidate the browser's credentials for the entire staging site.
app.use("/api", (_req, res, next) => {
  if (Reflect.get(globalThis, Symbol.for("sbstage-entry-1")) === true) {
    const status = res.status.bind(res);
    res.status = (code) => {
      if (code !== 401) return status(code);
      res.setHeader("X-SB-Panel-Status", "401");
      return status(403);
    };
  }
  next();
});

app.use(botWebhookRouter);
app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser(sessionSecret));
app.use("/api", async (req, _res, next) => {
  if (["POST","PUT","PATCH"].includes(req.method)) await ensureAliases();
  next();
});
app.use(attachUser(dashboardSnapshot, registrationRead));
// From here on an answer is worded in the language of the request (lib/i18n); the bot's webhook above stays as it is.
app.use(requestLanguage);

if (process.env.NODE_ENV !== "production") {
  app.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });
}

app.use("/api", router);

/** The reader of a request's body words its refusals in English; here they are said in the server's own words. */
function unreadableBody(err: unknown): string | null {
  const type: unknown = (err as { type?: unknown } | null)?.type;
  if (typeof type !== "string") return null;
  return type === "entity.too.large" ? "Göndərilən məlumat çox böyükdür" : "Yanlış sorğu";
}

const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  // A tariff or ledger entry retains its source even after cancellation.
  // Explain the reference instead of reporting a database failure on delete.
  const pg = err?.cause ?? err;
  if (!res.headersSent && pg?.code === "23503" && /^billing_(rules|entries)_(project|company|record)_id_fkey$/.test(pg.constraint)) {
    answerInLanguage(req, res);
    res.status(409).json({ error: "Bu məlumat tərəzi tarifi və ya ödəniş tarixçəsi ilə bağlıdır. Silmək mümkün deyil." });
    return;
  }
  if (/^\/api\/(?:bot\/(?:form|pdf|webhook)|contractors|ops|scale-billing|checks)(?:[/?]|$)/i.test(req.originalUrl)) {
    // JSON parser errors can contain the sender's entire request body.
    req.log?.error({ event: "private.http.error" }, "Request failed");
  } else {
    req.log?.error({ err }, "Unhandled error");
  }
  if (res.headersSent) {
    res.end();
    return;
  }
  const status = typeof err?.status === "number" ? err.status : 500;
  // a request that failed before its language was settled (an unreadable body, the session) is answered in it all the same
  answerInLanguage(req, res);
  const message = status === 500 ? "Daxili server xətası" : (unreadableBody(err) ?? String(err?.message ?? "Xəta"));
  res.status(status).json({ error: message });
};
app.use(errorHandler);

export default app;
