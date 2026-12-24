// `reader.page.links.v1`: which PDFs came from a web page, how each opens, and who may ask. The homes are written by the view's own
// code (home.ts), so what the worker reads is what the Reader keeps.
import { describe, expect, it, vi } from "vitest";
import { parsePageLinks } from "@mini/sdk/page-links";
import manifest from "../manifest.json";
import { EMPTY_HOME, homeKey, relinked, withPrint, withWeb, type Home } from "../src/home/home";
import { webHomes } from "../src/pageLinks";
import worker, { docKey } from "../src/worker";
import { RECENT_KEY } from "../src/core";

const BROWSER = { kind: "app", appId: "dev.mini.browser" };
const WS = "local:ws_1", T = 1_700_000_000_000;
const web = (url: string) => ({ url, title: "A page" });

/** Storage that answers reads and refuses everything else. */
function host(home: unknown, records: Record<string, unknown>[] = [], over: { actor?: unknown; task?: string } = {}) {
  const store = new Map<string, unknown>([[homeKey(WS), home], [homeKey("local:ws_2"), { v: 1, ...withWeb(EMPTY_HOME, "b.pdf", web("https://example.com/other"), T) }], [RECENT_KEY, records.map((r) => r.path)]]);
  for (const r of records) store.set(docKey(String(r.path)), r);
  const calls: string[] = [];
  const ctx = {
    actor: BROWSER, context: { workspace: WS }, settings: {}, log() {}, async invoke() { throw new Error("no"); }, ...over,
    async cap(cap: string, op: string, a: { key: string; keys: string[] }) {
      calls.push(`${cap}/${op}`);
      if (cap === "storage.kv" && op === "get") return { value: store.get(a.key) ?? null };
      if (cap === "storage.kv" && op === "getMany") return { values: Object.fromEntries(a.keys.map((k) => [k, store.get(k) ?? null])) };
      throw new Error(`may not ${op}`);
    },
  };
  return { ctx: ctx as never, calls };
}
const ask = async (ctx: never) => {
  const out = await worker["reader.page.links.v1"]({}, ctx);
  expect(parsePageLinks(JSON.parse(JSON.stringify(out)))).toEqual(out); // nothing is cut or dropped on the way
  return out;
};
const saved = (h: Home) => ({ v: 1, ...h });

describe("reader.page.links.v1", () => {
  it("answers each PDF that came from a page, by its title, opening at the page the person reached", async () => {
    let h = withWeb(EMPTY_HOME, "papers/attention.pdf", web("https://example.org/abs/1706?v=5"), T);
    h = withWeb(h, "old.pdf", web("https://example.org/old"), T - 5);
    h = withPrint(h, "mine.pdf", "a.b", T + 1);
    const { ctx, calls } = host(saved(h), [{ path: "papers/attention.pdf", title: "Attention is all you need", page: 12, pages: 15, updatedAt: T + 9 }]);
    expect(await ask(ctx)).toEqual({ items: [
      { id: docKey("papers/attention.pdf"), title: "Attention is all you need", kind: "PDF", sub: "papers", updatedAt: T + 9, open: { view: "main", params: { path: "papers/attention.pdf", page: 12 } }, pages: ["https://example.org/abs/1706?v=5"] },
      // One the recent list no longer holds goes by its file name.
      { id: docKey("old.pdf"), title: "old.pdf", kind: "PDF", updatedAt: T - 5, open: { view: "main", params: { path: "old.pdf" } }, pages: ["https://example.org/old"] },
    ] });
    expect(calls).toEqual(["storage.kv/get", "storage.kv/get", "storage.kv/getMany"]);
  });

  it("needs no `URL`, which the host's workers do not have", async () => {
    const { ctx } = host(saved(withWeb(EMPTY_HOME, "a.pdf", web("https://example.org/a"), T)));
    vi.stubGlobal("URL", undefined);
    try { expect((await ask(ctx)).items.map((i) => i.pages)).toEqual([["https://example.org/a"]]); } finally { vi.unstubAllGlobals(); }
  });

  it("follows a PDF that was renamed, and forgets the address when the person takes it off", async () => {
    const from = withWeb(EMPTY_HOME, "a.pdf", web("https://example.org/a"), T);
    expect((await ask(host(saved(relinked(from, "a.pdf", "b.pdf", T))).ctx)).items.map((i) => i.open.params)).toEqual([{ path: "b.pdf" }]);
    expect(await ask(host(saved(withWeb(from, "a.pdf", null, T))).ctx)).toEqual({ items: [] });
  });

  it("answers nobody but the Browser acting for the person, and reads nothing for them", async () => {
    const h = saved(withWeb(EMPTY_HOME, "a.pdf", web("https://example.org/a"), T));
    for (const who of [{ task: "run_1" }, { actor: { kind: "agent", appId: "dev.mini.browser" } }, { actor: { kind: "app", appId: "dev.mini.notes" } }, { actor: { kind: "user" } }, { actor: { kind: "external" } }]) {
      const { ctx, calls } = host(h, [], who);
      expect(await ask(ctx)).toEqual({ items: [] });
      expect(calls).toEqual([]);
    }
  });

  it("passes over what is not a home of a PDF here, and has nothing when nothing is kept", async () => {
    const pdfs = [null, 1, { path: "../x.pdf", web: web("https://example.org/x") }, { path: "x.txt", web: web("https://example.org/x") }, { path: "ok.pdf", web: web("file:///etc/passwd") }, { path: "two.pdf", web: web("https://example.org/2") }];
    expect((await ask(host({ v: 1, pdfs }).ctx)).items.map((i) => i.title)).toEqual(["two.pdf"]);
    for (const nothing of [null, undefined, 7, { v: 2, pdfs }, { v: 1 }]) expect(webHomes(nothing)).toEqual([]);
    expect(await ask(host(undefined).ctx)).toEqual({ items: [] });
  });

  it("is declared as the Browser finds it: read-only and answered by the worker", () => {
    expect(manifest.actions.find((a) => a.id === "reader.page.links.v1")).toMatchObject({ sideEffect: "none", handler: "worker" });
  });
});
