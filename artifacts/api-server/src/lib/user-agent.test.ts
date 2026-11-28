/**
 * What a browser says about itself, read from the `User-Agent` line and — when
 * the browser sends them — the `Sec-CH-UA-*` headers. The lines below are the
 * ones real browsers send; expectations are read off them by hand.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { describeClient } from "./user-agent";

type Seen = [kind: string | null, model: string | null, os: string | null, osVersion: string | null, browser: string | null, version: string | null];

function seen(userAgent: string, hints: Record<string, string> = {}): Seen {
  const d = describeClient({ "user-agent": userAgent, ...hints });
  return [d.deviceKind, d.deviceModel, d.osName, d.osVersion, d.browserName, d.browserVersion];
}

const CHROME_WIN = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const CHROME_ANDROID_FROZEN = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36";
const CHROME_MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

describe("from the User-Agent line alone", () => {
  test("computers", () => {
    // «Windows NT 10.0» is said by Windows 10 and 11 alike.
    assert.deepEqual(seen(CHROME_WIN), ["desktop", null, "Windows", "10/11", "Chrome", "124"]);
    assert.deepEqual(seen("Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:125.0) Gecko/20100101 Firefox/125.0"), ["desktop", null, "Windows", "10/11", "Firefox", "125"]);
    assert.deepEqual(seen(`${CHROME_WIN} Edg/124.0.2478.67`), ["desktop", null, "Windows", "10/11", "Microsoft Edge", "124.0.2478.67"]);
    assert.deepEqual(seen("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36 OPR/109.0.0.0"), ["desktop", null, "Windows", "10/11", "Opera", "109"]);
    assert.deepEqual(seen("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 YaBrowser/24.4.0.0 Safari/537.36"), ["desktop", null, "Windows", "10/11", "Yandex Browser", "24.4"]);
    assert.deepEqual(seen("Mozilla/5.0 (Windows NT 6.1; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/109.0.0.0 Safari/537.36"), ["desktop", null, "Windows", "7", "Chrome", "109"]);
    // Every current Mac browser says «10_15_7» whatever the real version is, so no version is shown.
    assert.deepEqual(seen("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4.1 Safari/605.1.15"), ["desktop", "Mac", "macOS", null, "Safari", "17.4.1"]);
    assert.deepEqual(seen("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_13_6) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/13.1.2 Safari/605.1.15"), ["desktop", "Mac", "macOS", "10.13.6", "Safari", "13.1.2"]);
    assert.deepEqual(seen("Mozilla/5.0 (X11; Linux x86_64; rv:124.0) Gecko/20100101 Firefox/124.0"), ["desktop", null, "Linux", null, "Firefox", "124"]);
    assert.deepEqual(seen("Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"), ["desktop", null, "ChromeOS", null, "Chrome", "124"]);
  });

  test("phones and tablets", () => {
    assert.deepEqual(
      seen("Mozilla/5.0 (iPhone; CPU iPhone OS 17_4_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4.1 Mobile/15E148 Safari/604.1"),
      ["mobile", "iPhone", "iOS", "17.4.1", "Safari", "17.4.1"],
    );
    assert.deepEqual(
      seen("Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/124.0.6367.88 Mobile/15E148 Safari/604.1"),
      ["mobile", "iPhone", "iOS", "17.4", "Chrome", "124.0.6367.88"],
    );
    assert.deepEqual(
      seen("Mozilla/5.0 (iPad; CPU OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1"),
      ["tablet", "iPad", "iPadOS", "16.6", "Safari", "16.6"],
    );
    // An older Android browser still names the model.
    assert.deepEqual(
      seen("Mozilla/5.0 (Linux; Android 13; SM-A536B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/112.0.0.0 Mobile Safari/537.36"),
      ["mobile", "SM-A536B", "Android", "13", "Chrome", "112"],
    );
    assert.deepEqual(
      seen("Mozilla/5.0 (Linux; Android 12; Redmi Note 9 Pro Build/SKQ1.211019.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/110.0.5481.153 Mobile Safari/537.36"),
      ["mobile", "Redmi Note 9 Pro", "Android", "12", "Chrome", "110.0.5481.153"],
    );
    assert.deepEqual(
      seen("Mozilla/5.0 (Linux; Android 13; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/23.0 Chrome/115.0.0.0 Mobile Safari/537.36"),
      ["mobile", "SM-S918B", "Android", "13", "Samsung Internet", "23"],
    );
    // No «Mobile» word: a tablet.
    assert.deepEqual(
      seen("Mozilla/5.0 (Linux; Android 13; SM-X700) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"),
      ["tablet", "SM-X700", "Android", "13", "Chrome", "120"],
    );
    // A current Android browser hides both: «Android 10; K» is a placeholder, so no model is shown.
    assert.deepEqual(seen(CHROME_ANDROID_FROZEN), ["mobile", null, "Android", "10", "Chrome", "124"]);
    assert.deepEqual(seen("Mozilla/5.0 (Android 14; Mobile; rv:125.0) Gecko/125.0 Firefox/125.0"), ["mobile", null, "Android", "14", "Firefox", "125"]);
  });

  test("something that is not a browser, or says nothing", () => {
    assert.deepEqual(seen("curl/8.4.0"), [null, null, null, null, null, null]);
    assert.deepEqual(seen(""), [null, null, null, null, null, null]);
    assert.equal(describeClient({}).userAgent, null);
    assert.equal(describeClient({ "user-agent": "curl/8.4.0" }).userAgent, "curl/8.4.0");
    assert.equal(describeClient({ "user-agent": "x".repeat(5000) }).userAgent!.length, 512, "a very long line is cut");
  });
});

describe("with the extra headers a browser sends when asked", () => {
  test("the real phone model and system version replace the placeholders", () => {
    assert.deepEqual(
      seen(CHROME_ANDROID_FROZEN, {
        "sec-ch-ua": '"Chromium";v="124", "Google Chrome";v="124", "Not-A.Brand";v="99"',
        "sec-ch-ua-mobile": "?1",
        "sec-ch-ua-platform": '"Android"',
        "sec-ch-ua-platform-version": '"14.0.0"',
        "sec-ch-ua-model": '"SM-A536B"',
        "sec-ch-ua-full-version-list": '"Chromium";v="124.0.6367.113", "Google Chrome";v="124.0.6367.113", "Not-A.Brand";v="99.0.0.0"',
      }),
      ["mobile", "SM-A536B", "Android", "14", "Chrome", "124.0.6367.113"],
    );
  });

  test("Windows 10 and 11 are told apart", () => {
    const hints = (platformVersion: string) => ({ "sec-ch-ua-platform": '"Windows"', "sec-ch-ua-platform-version": `"${platformVersion}"`, "sec-ch-ua-mobile": "?0" });
    assert.deepEqual(seen(CHROME_WIN, hints("15.0.0")), ["desktop", null, "Windows", "11", "Chrome", "124"]);
    assert.deepEqual(seen(CHROME_WIN, hints("13.0.0")), ["desktop", null, "Windows", "11", "Chrome", "124"]);
    assert.deepEqual(seen(CHROME_WIN, hints("10.0.0")), ["desktop", null, "Windows", "10", "Chrome", "124"]);
    // The platform alone, without its version, leaves the question open.
    assert.deepEqual(seen(CHROME_WIN, { "sec-ch-ua-platform": '"Windows"' }), ["desktop", null, "Windows", "10/11", "Chrome", "124"]);
  });

  test("a Mac states its real version; Linux states a kernel version, which is not shown", () => {
    assert.deepEqual(seen(CHROME_MAC, { "sec-ch-ua-platform": '"macOS"', "sec-ch-ua-platform-version": '"14.4.1"' }), ["desktop", "Mac", "macOS", "14.4.1", "Chrome", "124"]);
    assert.deepEqual(
      seen("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36", {
        "sec-ch-ua-platform": '"Linux"',
        "sec-ch-ua-platform-version": '"6.5.0"',
      }),
      ["desktop", null, "Linux", null, "Chrome", "124"],
    );
  });

  test("the exact browser version, and the own name of a browser that calls itself Chrome", () => {
    assert.deepEqual(
      seen(`${CHROME_WIN} Edg/124.0.0.0`, {
        "sec-ch-ua-full-version-list": '"Chromium";v="124.0.6367.119", "Microsoft Edge";v="124.0.2478.80", "Not-A.Brand";v="99.0.0.0"',
      }),
      ["desktop", null, "Windows", "10/11", "Microsoft Edge", "124.0.2478.80"],
    );
    assert.deepEqual(seen(CHROME_WIN, { "sec-ch-ua": '"Chromium";v="124", "Brave";v="124", "Not-A.Brand";v="99"' }), ["desktop", null, "Windows", "10/11", "Brave", "124"]);
    // Only the made-up filler and «Chromium» among the brands: it stays what the line says.
    assert.deepEqual(seen(CHROME_WIN, { "sec-ch-ua": '"Chromium";v="124", "Not(A:Brand";v="24"' }), ["desktop", null, "Windows", "10/11", "Chrome", "124"]);
    // The line names no browser we know, the brands name only the engine: the engine's name is what there is.
    assert.deepEqual(
      seen("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/155.0.0.0 Safari/537.36", {
        "sec-ch-ua": '"Chromium";v="155", "Not(A:Brand";v="24"',
        "sec-ch-ua-full-version-list": '"Chromium";v="155.0.8059.79", "Not(A:Brand";v="24.0.0.0"',
        "sec-ch-ua-platform": '"Linux"',
      }),
      ["desktop", null, "Linux", null, "Chromium", "155.0.8059.79"],
    );
    // …and without the brands nothing is guessed.
    assert.deepEqual(
      seen("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/155.0.0.0 Safari/537.36"),
      ["desktop", null, "Linux", null, null, null],
    );
  });

  test("headers that are not what they should be change nothing", () => {
    assert.deepEqual(
      seen(CHROME_WIN, {
        "sec-ch-ua-platform": "Windows", // no quotes
        "sec-ch-ua-platform-version": '"on bir"',
        "sec-ch-ua-model": '""',
        "sec-ch-ua-mobile": "?0",
        "sec-ch-ua-full-version-list": "nonsense",
      }),
      ["desktop", null, "Windows", "10/11", "Chrome", "124"],
    );
    const long = describeClient({ "user-agent": CHROME_ANDROID_FROZEN, "sec-ch-ua-model": `"${"M".repeat(500)}"` });
    assert.equal(long.deviceModel!.length, 80, "a very long model name is cut");
  });
});
