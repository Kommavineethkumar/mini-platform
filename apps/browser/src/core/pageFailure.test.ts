// Pre-mended in the Browser (settings.html#premended; STA-02 page failed to open, STA-03 page crashed twice): the card's words
// for a page that did not open, read from the engine's own words. What is safe is said only where it holds for the kind.
import { afterEach, describe, expect, it } from "vitest";
import { CRASH_AGAIN_MS, crashedAgain, hostOf, loadErrorFailed, noteCrash, pageFailure, resetCrashes } from "./pageFailure";

const URL_ = "https://docs.example/guide";
const chromium = (code: string) => `Could not open ${URL_}: net::${code}`;

describe("a page that did not open (STA-02)", () => {
  it("a failed look-up names the site, says nothing was sent, and offers only Try again", () => {
    const f = pageFailure({ failed: chromium("ERR_NAME_NOT_RESOLVED"), url: URL_ });
    expect(f.kind).toBe("dns");
    expect(f.title).toBe("docs.example can’t be found");
    expect(f.happened).toContain("could not find a site at the address docs.example");
    expect(f.safe).toBe("Nothing was sent to docs.example, and your other tabs keep working.");
    expect(f.todo).toContain("Check the spelling");
    expect(f.action).toEqual({ fix: "retry", label: "Try again" });
    expect(f.secondary).toBeUndefined();
    expect(f.details).toContain("net::ERR_NAME_NOT_RESOLVED");
    expect(`${f.title} ${f.happened} ${f.safe} ${f.todo}`).not.toMatch(/ERR_|net::/);
  });

  it("tells the network from the site: a failed look-up while the computer is offline is said as offline", () => {
    expect(pageFailure({ failed: chromium("ERR_INTERNET_DISCONNECTED"), url: URL_ }).kind).toBe("offline");
    const f = pageFailure({ failed: chromium("ERR_NAME_NOT_RESOLVED"), url: URL_, online: false });
    expect(f.kind).toBe("offline");
    expect(f.happened).toBe("This computer has no network, so Mini could not reach docs.example.");
    expect(f.todo).toBe("Check the network, then try again.");
  });

  it("a certificate it could not trust says why, says no cookies were shared, and never offers a way around it", () => {
    const f = pageFailure({ failed: chromium("ERR_CERT_DATE_INVALID"), url: URL_, engineName: "Chromium", offerBuiltIn: true });
    expect(f.kind).toBe("cert");
    expect(f.happened).toContain("has expired or is not valid yet");
    expect(f.safe).toContain("no cookies or sign-ins for docs.example were shared");
    expect(f.action?.fix).toBe("retry");
    expect(f.secondary).toBeUndefined(); // no other engine to dodge the check
    expect(JSON.stringify(f)).not.toMatch(/anyway|proceed|continue/i);
    expect(pageFailure({ failed: chromium("ERR_CERT_COMMON_NAME_INVALID"), url: URL_ }).happened).toContain("is for a different site");
    expect(pageFailure({ failed: chromium("ERR_CERT_AUTHORITY_INVALID"), url: URL_ }).happened).toContain("not from an authority this computer trusts");
  });

  // Only fictional engine messages and local-address strings; no connection or certificate is opened.
  it("does not let a local development URL turn an actual certificate failure into a DNS error", () => {
    const url = "https://localhost:5173/ERR_NAME_NOT_RESOLVED/ERR_CERT_DATE_INVALID";
    const failed = `Could not open ${url}: net::ERR_CERT_AUTHORITY_INVALID`;
    const f = pageFailure({ failed, url, engineName: "Chromium", offerBuiltIn: true });
    expect(f.kind).toBe("cert");
    expect(f.happened).toContain("not from an authority this computer trusts");
    expect(f.happened).not.toContain("expired");
    expect(f.secondary).toBeUndefined();
    expect(f.details).toBe(failed);
  });

  it.each([
    ["ERR_CERT_DATE_INVALID", "ERR_SSL_PROTOCOL_ERROR", "tls"],
    ["ERR_INTERNET_DISCONNECTED", "ERR_CONNECTION_RESET", "reset"],
    ["ERR_CONNECTION_REFUSED", "ERR_TIMED_OUT", "timeout"],
  ] as const)("classifies the actual reason, not the address's %s", (path, code, kind) => {
    const url = `https://localhost:5173/${path}`;
    const f = pageFailure({ failed: `Could not open ${url}: net::${code}`, url });
    expect(f.kind).toBe(kind);
    if (kind === "reset" || kind === "timeout") expect(f.safe).not.toContain("Nothing was sent");
  });

  it("does not invent a certificate error from a bare failed URL with no reason", () => {
    const url = "https://localhost:5173/ERR_CERT_AUTHORITY_INVALID";
    expect(pageFailure({ failed: `Could not open ${url}`, url }).kind).toBe("other");
  });

  it("each network kind gets its own words, and a safe line only where it holds", () => {
    const refused = pageFailure({ failed: chromium("ERR_CONNECTION_REFUSED"), url: URL_ });
    expect(refused.kind).toBe("refused");
    expect(refused.safe).toContain("Nothing was sent to docs.example");
    // The site was reached, so a reset or a timeout cannot promise nothing was sent.
    for (const code of ["ERR_CONNECTION_RESET", "ERR_EMPTY_RESPONSE", "ERR_TIMED_OUT", "ERR_TOO_MANY_REDIRECTS"]) {
      const f = pageFailure({ failed: chromium(code), url: URL_ });
      expect(f.safe).toBe("Your other tabs keep working.");
    }
    expect(pageFailure({ failed: chromium("ERR_PROXY_CONNECTION_FAILED"), url: URL_ }).kind).toBe("proxy");
    expect(pageFailure({ failed: chromium("ERR_SSL_PROTOCOL_ERROR"), url: URL_ }).kind).toBe("tls");
  });

  it("an address no engine can open, or a block, gets no button at all", () => {
    for (const code of ["ERR_UNKNOWN_URL_SCHEME", "ERR_FILE_NOT_FOUND", "ERR_BLOCKED_BY_ADMINISTRATOR"]) {
      const f = pageFailure({ failed: chromium(code), url: URL_, offerBuiltIn: true });
      expect(f.action).toBeUndefined();
      expect(f.secondary).toBeUndefined();
    }
  });

  it("WebKit's sentences are read the same way", () => {
    expect(pageFailure({ failed: "A server with the specified hostname could not be found.", url: URL_ }).kind).toBe("dns");
    expect(pageFailure({ failed: "The Internet connection appears to be offline.", url: URL_ }).kind).toBe("offline");
    expect(pageFailure({ failed: "The request timed out.", url: URL_ }).kind).toBe("timeout");
  });

  it("an engine that could not open the page offers Built-in first and Try again second, without repeating the advice", () => {
    const f = pageFailure({ failed: "macOS stopped the engine as it started. You can try again, or open this tab in Built-in.", url: URL_, engineName: "Chromium", offerBuiltIn: true });
    expect(f.kind).toBe("engine");
    expect(f.title).toBe("Chromium could not open this page");
    expect(f.happened).toBe("macOS stopped the engine as it started.");
    expect(f.safe).toBeUndefined();
    expect(f.action).toEqual({ fix: "builtin", label: "Open in Built-in" });
    expect(f.secondary).toEqual({ fix: "retry", label: "Try again" });
  });

  it("words it cannot read stay behind Details, under a plain sentence", () => {
    const f = pageFailure({ failed: "Error: wv_create failed (code 7)", url: URL_ });
    expect(f.kind).toBe("other");
    expect(f.happened).toBe("The page could not be opened.");
    expect(f.details).toBe("Error: wv_create failed (code 7)");
    const plain = pageFailure({ failed: "The destination page could not load.", url: URL_ });
    expect(plain.happened).toBe("The destination page could not load.");
    expect(plain.details).toBeUndefined();
  });

  it("hostOf only names web addresses", () => {
    expect(hostOf("https://www.docs.example/a")).toBe("docs.example");
    expect(hostOf("file:///tmp/a.html")).toBeUndefined();
    expect(hostOf("not a url")).toBeUndefined();
    expect(pageFailure({ failed: "net::ERR_NAME_NOT_RESOLVED", url: "file:///x" }).title).toBe("The site can’t be found");
  });
});

describe("a page that crashed (STA-03)", () => {
  afterEach(() => resetCrashes());

  it("the first crash says Mini keeps running and offers Reload, never by itself", () => {
    const f = pageFailure({ failed: "crashed", url: "https://maps.example/", engineName: "Chromium", offerBuiltIn: true });
    expect(f.kind).toBe("crash");
    expect(f.title).toBe("This page crashed");
    expect(f.happened).toContain("maps.example");
    expect(f.safe).toBe("Mini and your other apps keep running.");
    expect(f.action).toEqual({ fix: "reload", label: "Reload" });
  });

  it("the CEF engine going away under the page (helper_restarted) is told as a crash with Reload, not a blank tab", () => {
    const e = { event: "loadError", crashed: true, reason: "helper_restarted", promptsDropped: 1, error: "The browser engine restarted to recover. Reloading restores this page." };
    const f = pageFailure({ failed: loadErrorFailed(e), url: "https://maps.example/", engineName: "CEF", offerBuiltIn: true });
    expect(f.kind).toBe("crash");
    expect(f.title).toBe("This page crashed");
    expect(f.action).toEqual({ fix: "reload", label: "Reload" });
    // An ordinary load error keeps the engine's own words.
    expect(loadErrorFailed({ error: "net::ERR_NAME_NOT_RESOLVED" })).toBe("net::ERR_NAME_NOT_RESOLVED");
    expect(loadErrorFailed({})).toBe("The page could not load.");
  });

  it("a second crash soon after is told as crashed twice, with Built-in first where there is another engine", () => {
    expect(noteCrash("t1", 1000)).toBe(false);
    expect(crashedAgain("t1")).toBe(false);
    expect(noteCrash("t1", 1000 + 30_000)).toBe(true);
    expect(crashedAgain("t1")).toBe(true);
    const f = pageFailure({ failed: "crashed", url: "https://maps.example/", engineName: "Chromium", offerBuiltIn: true, crashedAgain: true });
    expect(f.title).toBe("This page crashed twice");
    expect(f.action?.fix).toBe("builtin");
    expect(f.secondary?.fix).toBe("reload");
    const builtIn = pageFailure({ failed: "crashed", url: "https://maps.example/", crashedAgain: true });
    expect(builtIn.action?.fix).toBe("reload");
    expect(builtIn.secondary).toBeUndefined();
    // Long after, it is a first crash again; other tabs are counted on their own.
    expect(noteCrash("t1", 1000 + 30_000 + CRASH_AGAIN_MS + 1)).toBe(false);
    expect(crashedAgain("t1")).toBe(false);
    expect(noteCrash("t2", 5000)).toBe(false);
  });

  it("an engine that stopped or closed the page says so without claiming other tabs in it are fine", () => {
    const stopped = pageFailure({ failed: "engine_stopped", url: URL_, engineName: "Chromium", offerBuiltIn: true });
    expect(stopped.title).toBe("Chromium stopped");
    expect(stopped.safe).toBe("Your tabs in Built-in keep working.");
    expect(stopped.secondary?.fix).toBe("builtin");
    const closed = pageFailure({ failed: "target_closed", url: URL_, engineName: "Chromium" });
    expect(closed.kind).toBe("closed");
    expect(closed.safe).toBeUndefined();
  });

  it("a tab only the desktop app can open says so, and offers no Try again that could not help", () => {
    const f = pageFailure({ failed: "Private tabs open pages only in the Mini desktop app. Here a page could not be kept private.", url: URL_ });
    expect(f.kind).toBe("app");
    expect(f.title).toBe("This tab needs the Mini desktop app");
    expect(f.happened).toContain("Private tabs");
    expect(f.action).toBeUndefined();
    expect(f.details).toBeUndefined();
  });
});
