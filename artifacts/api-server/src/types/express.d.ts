import type { User } from "@workspace/db";

declare global {
  namespace Express {
    interface Request {
      user?: User;
      sessionId?: string;
      /** True when the profile is bound to approved devices and this session passed the device check. */
      deviceVerified?: boolean;
      /** The language this request is answered in: the `X-Language` header, else the account's language, else Azerbaijani. */
      lang?: "az" | "ru";
    }
  }
}

export {};
