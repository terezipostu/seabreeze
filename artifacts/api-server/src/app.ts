import express, { type Express, type ErrorRequestHandler } from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import pinoHttp from "pino-http";
import router from "./routes";
import { logger } from "./lib/logger";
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
          url: req.url?.split("?")[0],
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
app.use(botWebhookRouter);
// Authentication responses, including rejected or malformed requests, must not be cached.
app.use("/api/auth", (_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});
app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser(sessionSecret));
app.use(attachUser);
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
  // Parser errors can contain the original request body, including passwords.
  const requestPath = req.originalUrl.split("?")[0] ?? "";
  if (/^\/api\/auth(?:\/|$)/i.test(requestPath) || (err && typeof err === "object" && "body" in err)) {
    req.log?.error({ status: typeof err?.status === "number" ? err.status : 500 }, "Sensitive request failed");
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
