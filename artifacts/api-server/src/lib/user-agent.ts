/**
 * What a browser says about itself: kind of device, model, system, browser.
 *
 * Two sources are read. The `User-Agent` line every browser sends, and — from
 * Chromium browsers that were asked for them (the panel page carries the
 * `Accept-CH` request) — the `Sec-CH-UA-*` headers, which are the only place
 * the real phone model and the real system version still appear: those
 * browsers freeze both in the `User-Agent` line («Android 10; K»,
 * «Windows NT 10.0» on Windows 11 too).
 *
 * Everything here is the browser's own word and is shown as a hint for the
 * reviewer, never used for a decision.
 */
import type { IncomingHttpHeaders } from "node:http";
import type { DeviceKind } from "@workspace/db";

export type ClientDescription = {
  userAgent: string | null;
  deviceKind: DeviceKind | null;
  deviceModel: string | null;
  osName: string | null;
  osVersion: string | null;
  browserName: string | null;
  browserVersion: string | null;
};

const MAX_UA = 512;
const MAX_FIELD = 80;

function header(headers: IncomingHttpHeaders, name: string): string {
  const value = headers[name];
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

/** A structured-header string: «"Windows"» → Windows. */
function quoted(value: string): string | null {
  const m = /^\s*"((?:[^"\\]|\\.)*)"\s*$/.exec(value);
  const inner = (m ? m[1]!.replace(/\\(.)/g, "$1") : "").trim();
  return inner === "" ? null : inner.slice(0, MAX_FIELD);
}

/** «"Chromium";v="124", "Not-A.Brand";v="99"» → [[Chromium, 124], …] */
function brandList(value: string): [string, string][] {
  const out: [string, string][] = [];
  const re = /"((?:[^"\\]|\\.)*)"\s*;\s*v="([^"]*)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(value)) !== null) out.push([m[1]!.replace(/\\(.)/g, "$1"), m[2]!]);
  return out;
}

/** «124.0.0.0» → «124», «17.4.0» → «17.4», «10_15_7» → «10.15.7». */
function tidyVersion(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let v = raw.replace(/_/g, ".").trim();
  if (!/^\d+(\.\d+)*$/.test(v)) return null;
  while (/\.0$/.test(v)) v = v.slice(0, -2);
  return v.slice(0, 32);
}

/**
 * «NT 10.0» is what both Windows 10 and Windows 11 say in the `User-Agent`
 * line; only the extra headers tell them apart, and a browser that does not
 * send them (Firefox) leaves the question open — so the label says both.
 */
const WINDOWS_NT: Record<string, string> = { "10.0": "10/11", "6.3": "8.1", "6.2": "8", "6.1": "7" };

type Browser = { name: string; version: string | null; brand: RegExp };

function browserOf(ua: string): Browser | null {
  const pick = (re: RegExp): string | null => tidyVersion(re.exec(ua)?.[1]);
  // Order matters: nearly every browser also names Chrome and Safari.
  if (/\bEdg(?:e|A|iOS)?\//.test(ua)) return { name: "Microsoft Edge", version: pick(/\bEdg(?:e|A|iOS)?\/([\d.]+)/), brand: /edge/i };
  if (/\bOPR\//.test(ua)) return { name: "Opera", version: pick(/\bOPR\/([\d.]+)/), brand: /opera/i };
  if (/\bYaBrowser\//.test(ua)) return { name: "Yandex Browser", version: pick(/\bYaBrowser\/([\d.]+)/), brand: /yandex|yabrowser/i };
  if (/\bSamsungBrowser\//.test(ua)) return { name: "Samsung Internet", version: pick(/\bSamsungBrowser\/([\d.]+)/), brand: /samsung/i };
  if (/\b(?:Firefox|FxiOS)\//.test(ua)) return { name: "Firefox", version: pick(/\b(?:Firefox|FxiOS)\/([\d.]+)/), brand: /firefox/i };
  if (/\b(?:Chrome|CriOS)\//.test(ua)) return { name: "Chrome", version: pick(/\b(?:Chrome|CriOS)\/([\d.]+)/), brand: /google chrome/i };
  if (/\bSafari\//.test(ua) && /\bVersion\//.test(ua)) return { name: "Safari", version: pick(/\bVersion\/([\d.]+)/), brand: /safari/i };
  return null;
}

export function describeClient(headers: IncomingHttpHeaders): ClientDescription {
  const ua = header(headers, "user-agent").slice(0, MAX_UA);
  const out: ClientDescription = {
    userAgent: ua === "" ? null : ua,
    deviceKind: null,
    deviceModel: null,
    osName: null,
    osVersion: null,
    browserName: null,
    browserVersion: null,
  };

  // ---- system and model, from the User-Agent line
  let m: RegExpExecArray | null;
  if ((m = /\b(iPhone|iPad|iPod)\b.*?\bOS (\d+(?:_\d+)*)/.exec(ua)) !== null) {
    out.osName = m[1] === "iPad" ? "iPadOS" : "iOS";
    out.osVersion = tidyVersion(m[2]);
    out.deviceModel = m[1]!;
    out.deviceKind = m[1] === "iPad" ? "tablet" : "mobile";
  } else if ((m = /\bAndroid(?: (\d+(?:\.\d+)*))?/.exec(ua)) !== null) {
    out.osName = "Android";
    out.osVersion = tidyVersion(m[1]);
    out.deviceKind = /\bMobile\b/.test(ua) ? "mobile" : "tablet";
    // «(Linux; Android 13; SM-A536B Build/…)» — «K» is the placeholder of browsers that hide the model.
    const model = /\bAndroid [\d.]+;\s*([^;)]+?)(?:\s+Build\/[^;)]*)?\s*[;)]/.exec(ua)?.[1]?.trim();
    if (model && model !== "K" && !/^(wv|Mobile|Tablet|rv:[\d.]+)$/i.test(model)) out.deviceModel = model.slice(0, MAX_FIELD);
  } else if ((m = /\bWindows NT (\d+\.\d+)/.exec(ua)) !== null) {
    out.osName = "Windows";
    out.osVersion = WINDOWS_NT[m[1]!] ?? null;
    out.deviceKind = "desktop";
  } else if ((m = /\bMac OS X (\d+(?:[._]\d+)*)/.exec(ua)) !== null) {
    out.osName = "macOS";
    // «10_15_7» is what every current Mac browser says whatever the real version is — it tells nothing.
    const version = tidyVersion(m[1]);
    out.osVersion = version === "10.15.7" ? null : version;
    out.deviceModel = "Mac";
    out.deviceKind = "desktop";
  } else if (/\bCrOS\b/.test(ua)) {
    out.osName = "ChromeOS";
    out.deviceKind = "desktop";
  } else if (/\bLinux\b|\bX11\b/.test(ua)) {
    out.osName = "Linux";
    out.deviceKind = "desktop";
  }
  if (out.deviceKind === null && /\bMobi/.test(ua)) out.deviceKind = "mobile";

  const browser = browserOf(ua);
  if (browser) {
    out.browserName = browser.name;
    out.browserVersion = browser.version;
  }

  // ---- what the browser was asked to state precisely
  const platform = quoted(header(headers, "sec-ch-ua-platform"));
  const platformVersion = quoted(header(headers, "sec-ch-ua-platform-version"));
  if (platform) {
    if (platform === "Windows") {
      out.osName = "Windows";
      const major = Number((platformVersion ?? "").split(".")[0]);
      // The browser reports the platform build family: 13 and above is Windows 11, 1–10 is Windows 10.
      if (platformVersion && Number.isFinite(major)) out.osVersion = major >= 13 ? "11" : major > 0 ? "10" : out.osVersion;
    } else {
      out.osName = platform === "Chrome OS" || platform === "Chromium OS" ? "ChromeOS" : platform;
      // On Linux the «platform version» is the kernel's, which says nothing to a reviewer.
      out.osVersion = platform === "Linux" ? null : (tidyVersion(platformVersion) ?? out.osVersion);
    }
  }
  const model = quoted(header(headers, "sec-ch-ua-model"));
  if (model) out.deviceModel = model;
  if (header(headers, "sec-ch-ua-mobile").trim() === "?1" && out.deviceKind !== "tablet") out.deviceKind = "mobile";

  const full = brandList(header(headers, "sec-ch-ua-full-version-list"));
  const brief = brandList(header(headers, "sec-ch-ua"));
  const exact = browser
    ? (full.find(([name]) => browser.brand.test(name)) ?? brief.find(([name]) => browser.brand.test(name)))
    : undefined;
  if (exact) {
    const version = tidyVersion(exact[1]);
    if (version) out.browserVersion = version;
  } else if (!browser || browser.name === "Chrome") {
    // A browser built on Chromium that calls itself «Chrome» in the `User-Agent` line (or gives no
    // known name there) still names itself among the brands, next to «Chromium» and a made-up filler.
    const named = [...full, ...brief].find(([name]) => !/not.?a.?brand|chromium|google chrome/i.test(name));
    if (named) {
      out.browserName = named[0].slice(0, MAX_FIELD);
      out.browserVersion = tidyVersion(named[1]) ?? out.browserVersion;
    } else if (!browser) {
      // No name anywhere but the engine's own: a plain Chromium build.
      const engine = [...full, ...brief].find(([name]) => /^chromium$/i.test(name));
      if (engine) {
        out.browserName = "Chromium";
        out.browserVersion = tidyVersion(engine[1]);
      }
    }
  }
  return out;
}
