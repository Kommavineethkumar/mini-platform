// Work per keystroke in the address bar and per history push: URL parses counted with a counting `URL`.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mergeHistory } from "./hostHistory";
import { suggest } from "./suggest";
import type { HistoryEntry } from "./types";

const NOW = Date.parse("2026-11-07T12:00:00Z");
const RealURL = globalThis.URL;
let parses = 0;
beforeEach(() => {
  parses = 0;
  globalThis.URL = class extends RealURL { constructor(u: string | URL, b?: string | URL) { super(u, b); parses++; } } as typeof URL;
});
afterEach(() => { globalThis.URL = RealURL; });

const hosts = ["github.com", "docs.rs", "news.ycombinator.com", "www.example.com", "developer.mozilla.org", "tauri.app"];
/** `n` visits over `pages` distinct pages, oldest first. */
function history(n: number, pages = 1500): HistoryEntry[] {
  return Array.from({ length: n }, (_, i) => {
    const p = (i * 7919) % pages;
    return { url: `https://${hosts[p % hosts.length]}/p/${p}?q=${p % 11}`, title: `Page ${p} about ${p % 3 ? "rust" : "git"} things`, visitedAt: NOW - (n - i) * 60_000, by: i % 5 ? "you" : "agent" };
  });
}
const input = (h: HistoryEntry[]) => ({ tabs: [], bookmarks: [], history: h, engine: "duckduckgo" as const, now: NOW });

describe("address bar work", () => {
  it("parses each history page once across keystrokes, not on every key", () => {
    const h = history(5000);
    const per: number[] = [];
    let out = "";
    for (const q of ["g", "gi", "git", "gith", "githu", "github"]) {
      parses = 0;
      out += `${JSON.stringify(suggest(q, input(h))).length},`;
      per.push(parses);
    }
    console.log(`[measure] URL parses per keystroke over 5000 visits: ${per.join(", ")} (rows ${out})`);
    // Two parses (urlKey, hostOf) per distinct page on the first key; none after.
    expect(per[0]).toBeLessThanOrEqual(2 * 1500 + 10);
    for (const n of per.slice(1)) expect(n).toBeLessThanOrEqual(10);
  });

  it("ranks exactly as before the parse cache (fingerprint of many queries)", async () => {
    const h = history(3000, 900).map((e, i) => (i % 97 ? e : { ...e, url: `https://www.github.com/tauri-apps/p${i}/`, title: "" }));
    const tabs = [{ id: "t1", url: "https://github.com/tauri-apps/wry", title: "WRY", pinned: false, private: false, agent: false, lastActive: NOW }];
    const bookmarks = [{ id: "b1", url: "https://docs.rs/p/3?q=3", title: "Docs three", folder: null, addedAt: NOW }];
    let all = "";
    for (const q of ["g", "git", "github.com/tauri", "rust things", "docs.rs/p/3", "page 12", "news", "www.example.com/p/", "zzz", "tauri p1"]) {
      all += JSON.stringify(suggest(q, { tabs, bookmarks, history: h, engine: "duckduckgo", now: NOW, currentTab: "t1" }));
    }
    const digest = Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(all))).toString("hex").slice(0, 16);
    console.log(`[measure] ranking fingerprint ${digest} (${all.length} chars)`);
    // Recorded with the uncached scan this replaced; change it only with a deliberate ranking change.
    expect(digest).toBe("e9fc8c7d6f596bec");
  });

  it("scans at most the newest 5000 entries", () => {
    const h = history(8000);
    const old = { url: "https://only-old.example/x", title: "zzqx", visitedAt: NOW - 9e9, by: "you" as const };
    expect(suggest("zzqx", input([old, ...h])).some((r) => r.url === old.url)).toBe(false);
    expect(suggest("zzqx", input([...h, { ...old, visitedAt: NOW }])).some((r) => r.url === old.url)).toBe(true);
  });

  it("re-merges host history after a push without re-parsing every entry", () => {
    const local = history(5000);
    const remote = history(400, 300).map((e, i) => ({ ...e, id: `h${i}`, visitedAt: e.visitedAt + 1 }));
    parses = 0;
    const first = mergeHistory(local, remote);
    const firstParses = parses;
    parses = 0;
    const pushed = [...local.slice(1), { url: "https://new.example/a", title: "New", visitedAt: NOW, by: "you" as const }];
    const second = mergeHistory(pushed, remote);
    console.log(`[measure] mergeHistory parses: first=${firstParses} after one push=${parses}`);
    expect(first.length).toBeGreaterThan(400);
    expect(second.at(-1)?.url).toBe("https://new.example/a");
    expect(parses).toBeLessThanOrEqual(2);
  });
});
