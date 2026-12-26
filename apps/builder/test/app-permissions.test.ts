import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { deriveCaps } from "../src/core/app/permissions";
import { sanitize } from "../src/core/app/sanitize";

const page = (script: string, body = "<main id=\"app\"></main>") =>
  `<!doctype html>\n<html lang="en">\n<head><meta charset="utf-8"></head>\n<body>\n${body}\n<script>\n${script}\n</script>\n</body>\n</html>`;

describe("deriveCaps (§1.7)", () => {
  it("gives storage.kv for a localStorage use, and for sessionStorage", () => {
    expect(deriveCaps(page("const s = JSON.parse(localStorage.getItem('app:x') || '[]');"), [], [])).toEqual({
      caps: ["storage.kv"],
      added: ["storage.kv"],
      sites: [],
      addedSites: [],
    });
    expect(deriveCaps(page("sessionStorage.setItem('app:y', '1');"), [], []).caps).toEqual(["storage.kv"]);
  });

  it("gives notify for Notification and for mini.notify", () => {
    expect(deriveCaps(page("new Notification('Time to stretch');"), [], []).caps).toEqual(["notify"]);
    expect(deriveCaps(page("mini.notify({ title: 'Done' });"), [], []).caps).toEqual(["notify"]);
  });

  it("lists both in a fixed order", () => {
    const html = page("mini.notify({ title: 'Saved' });\nlocalStorage.setItem('app:z', '1');");
    expect(deriveCaps(html, [], []).caps).toEqual(["storage.kv", "notify"]);
  });

  it("gives nothing when the header asks for notify but nothing uses it", () => {
    expect(deriveCaps(page("document.title = 'Plain';"), ["notify"], [])).toEqual({ caps: [], added: [], sites: [], addedSites: [] });
    expect(deriveCaps(page("document.title = 'Plain';"), ["storage.kv", "notify"], ["notify"])).toEqual({
      caps: [],
      added: [],
      sites: [],
      addedSites: [],
    });
  });

  it("looks only at runnable scripts, not page text, data blocks or near-miss names", () => {
    const body = '<p>Notification settings and localStorage tips</p>\n<script type="application/json">{"k":"localStorage"}</script>';
    expect(deriveCaps(page("const myNotifications = []; const mylocalStorageCopy = 1;", body), [], []).caps).toEqual([]);
    expect(deriveCaps(page("x", "<script type='module'>Notification.requestPermission();</script>"), [], []).caps).toEqual([
      "notify",
    ]);
  });

  it("computes added against prev", () => {
    const html = page("localStorage.setItem('app:a', '1');\nnew Notification('Hi');");
    expect(deriveCaps(html, [], ["storage.kv"])).toEqual({ caps: ["storage.kv", "notify"], added: ["notify"], sites: [], addedSites: [] });
    expect(deriveCaps(html, [], ["storage.kv", "notify"]).added).toEqual([]);
    // A cap the new html no longer uses leaves `caps` and never shows up in `added`.
    expect(deriveCaps(page("document.title = 'x';"), [], ["storage.kv"])).toEqual({ caps: [], added: [], sites: [], addedSites: [] });
  });

  it("never produces net.fetch or model from a raw fetch or the header's list, or anything outside the platform table", () => {
    const script = [
      "fetch('https://api.example.com/data');",
      "new WebSocket('wss://example.com');",
      "navigator.geolocation.getCurrentPosition(() => {});",
      "mini.call('host.fs.read', {});",
      "localStorage.setItem('app:k', '1');",
      "new Notification('x');",
    ].join("\n");
    const request = ["net.fetch:api.example.com", "host.fs", "actions.invoke", "model", "storage.kv", "notify"];
    const { caps, added } = deriveCaps(page(script, "<p>Use api.example.com</p>"), request, []);
    for (const cap of [...caps, ...added]) expect(["storage.kv", "notify"]).toContain(cap);
    expect(caps.some((c) => c.startsWith("net."))).toBe(false);
  });

  it("finds storage.kv in the sanitised probe app (e7 habit tracker)", () => {
    const { html } = sanitize(readFileSync(new URL("./fixtures/e7_base.html", import.meta.url), "utf8"));
    expect(deriveCaps(html, ["storage.kv"], [])).toEqual({ caps: ["storage.kv"], added: ["storage.kv"], sites: [], addedSites: [] });
  });
});
