// Page updates in Mini's sidebar while no Browser view is open: the worker keeps the rows in step with what is new.
import { describe, expect, it } from "vitest";
import type { SidebarEntry } from "../core/sidebar";
import { KV, type Tab } from "../core/types";
import { DAY, type Watch } from "./core/types";
import { WATCH_KV } from "./store";
import { publishUpdates } from "./updatesSidebar";
import { watchActions, type Ctx } from "./worker";

const NOW = Date.now();
const watch = (id: string, over: Partial<Watch> = {}): Watch => ({
  id, url: `https://${id}.example/page?token=abc`, title: `Page ${id}`, ask: "", rule: { kind: "change" }, every: 60, once: false, tell: "summary", allowModel: false,
  owner: { kind: "person" }, status: "on", createdAt: 1, updatedAt: 1, until: NOW + DAY, nextAt: NOW, fails: 0, matches: 1, ...over,
});
const tab = (id: string, url: string): Tab => ({ id, url, title: `Tab ${id}`, pinned: false, private: false, agent: false, lastActive: 1 });
const row = (id: string): SidebarEntry => ({ id, kind: "tab", title: `Tab ${id}`, subtitle: "Sleeping", ownerInstance: "v1" });

/** Every watch has news, except those named in `still`. */
function host(watches: Watch[], o: { tabs?: Tab[]; entries?: SidebarEntry[]; still?: string[] } = {}) {
  const events = watches.filter((w) => !o.still?.includes(w.id)).map((w, i) => ({ seq: i + 1, kind: "match", at: NOW - 1000 - i, watch: { id: w.id, url: w.url, title: w.title, ask: "" }, quote: "Doors open at eight", added: ["Doors open at eight"] }));
  const kv = new Map<string, unknown>([[WATCH_KV.list, { v: 1, watches }], [WATCH_KV.events, { v: 1, next: 99, events }], [KV.tabs, { tabs: o.tabs ?? [], groups: [], activeId: null, rev: 1 }]]);
  const entries = new Map((o.entries ?? []).map((e) => [e.id, e]));
  let sends = 0;
  const cap = async (c: string, op: string, a: any = {}): Promise<unknown> => {
    switch (`${c}/${op}`) {
      case "storage.kv/get": return { value: structuredClone(kv.get(a.key)) ?? null };
      case "storage.kv/compareExchangeMany":
        for (const [k, v] of Object.entries(a.entries)) kv.set(k, structuredClone(v));
        for (const k of a.deleteKeys ?? []) kv.delete(k);
        return { swapped: true };
      case "shell.sidebar/list": return { entries: [...entries.values()] };
      case "shell.sidebar/upsert": sends++; for (const e of a.entries) entries.set(e.id, structuredClone(e)); return {};
      case "shell.sidebar/remove": sends++; for (const id of a.ids) entries.delete(id); return {};
      default: return {};
    }
  };
  const ctx: Ctx = { cap, actor: { kind: "user" } };
  return { ctx, rows: () => [...entries.values()], sends: () => sends };
}

describe("the sidebar with no Browser view open", () => {
  it("marks the open tab, gives a page that is not open a row, and leaves every other row as it is", async () => {
    const h = host([watch("a"), watch("b")], { tabs: [tab("t1", watch("a").url), tab("t2", "https://other.example/")], entries: [row("t1"), row("t2")] });
    await publishUpdates(h.ctx);
    const rows = h.rows();
    expect(rows.map((e) => e.id)).toEqual(["t1", "t2", "update:b"]);
    expect(rows[0]).toEqual({ ...row("t1"), subtitle: "Changed · Sleeping", state: { unread: true } });
    expect(rows[1]).toEqual(row("t2"));
    expect(rows[2]).toMatchObject({ private: true, title: "Page b", subtitle: "“Doors open at eight”" });
    expect(JSON.stringify(rows)).not.toContain("token");
    // A second time changes nothing, and looking at both, wherever that was, takes all of it away again.
    await publishUpdates(h.ctx);
    expect(h.rows()).toEqual(rows);
    await watchActions["browser.watch.seen.v1"]({ ids: ["a", "b"], upTo: NOW }, h.ctx);
    expect(h.rows()).toEqual([row("t1"), row("t2")]);
  });
  it("sends nothing while nothing is new", async () => {
    const h = host([watch("a")], { still: ["a"], entries: [row("t1")] });
    await publishUpdates(h.ctx);
    expect(h.sends()).toBe(0);
  });
  it("lets go of the row of a page that is no longer watched", async () => {
    const h = host([watch("a")]);
    await publishUpdates(h.ctx);
    expect(h.rows()).toHaveLength(1);
    await watchActions["browser.watch.remove.v1"]({ id: "a" }, h.ctx);
    expect(h.rows()).toEqual([]);
  });
});
