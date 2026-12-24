// @vitest-environment happy-dom
// Team links on the real App, over a small stand-in room (test/two-people.integration.test.tsx runs it on a real Portal).
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { NEW_WIDGETS_KEY } from "../src/core/newWidgets";
import { LINKS_LAST_KEY, type LinksValue } from "../src/core/teamLinks";
import { TEAM_HIDDEN_KEY } from "../src/core/teamToday";
import type { Instance } from "../src/core/types";
import { Store } from "../src/store";
import { catalogOpen } from "../src/ui/App";
import { editing, modal } from "../src/ui/ctx";
import { button, key, labHost, mountLab, press, settle } from "./labKit";

type Entry = { id: string; value: unknown; seq: number; by: string; at: number; pending?: true };
const fail = (code: string) => Object.assign(new Error(code), { collabCode: code });
class FakeRoom {
  rows = new Map<string, Entry>(); readOnly = false; status = "live"; closed = false; seq = 1;
  refuse: string[] = []; writes: { id: string; value: LinksValue }[] = []; kept: unknown[] = []; dropped = 0;
  private subs = new Map<string, Set<(e: unknown) => void>>();
  constructor(readonly scope: Record<string, unknown>) {}
  entries() { return [...this.rows.values()]; }
  get(id: string) { return this.rows.get(id); }
  presence() { return []; }
  unsent() { return this.kept; }
  async discardUnsent() { this.kept = []; this.dropped++; }
  subscribe(t: string, f: (e: unknown) => void) { const s = this.subs.get(t) ?? new Set(); this.subs.set(t, s); s.add(f); return () => { s.delete(f); }; }
  say(t: string, e: unknown = {}) { for (const f of this.subs.get(t) ?? []) f(e); }
  put(id: string, value: unknown, by = "ben", at = Date.now()) { this.rows.set(id, { id, value, by, at, seq: ++this.seq }); this.say("change"); }
  drop(id: string) { this.rows.delete(id); this.say("change"); }
  private check(id: string, ifSeq?: number) {
    const no = this.refuse.shift(); if (no) throw fail(no);
    if (ifSeq !== undefined && ifSeq !== (this.rows.get(id)?.seq ?? 0)) { this.say("conflict", { id, theirs: this.rows.get(id) }); throw fail("collab_conflict"); }
  }
  async update(id: string, value: LinksValue, o?: { ifSeq?: number }) { this.check(id, o?.ifSeq); this.writes.push({ id, value }); this.put(id, structuredClone(value), "me"); return this.rows.get(id); }
  async remove(id: string, o?: { ifSeq?: number }) { this.check(id, o?.ifSeq); this.drop(id); }
  async batch(ops: { id: string }[]) { for (const o of ops) this.drop(o.id); }
  close() { this.closed = true; this.status = "closed"; }
}
const H = vi.hoisted(() => ({ collab: undefined as unknown, sent: [] as unknown[] }));
vi.mock("@mini/sdk", async () => {
  const { redactWidgetOutput } = await import("@mini/types/redaction");
  return { mini: { audience: {}, get collab() { return H.collab; }, intents: { send: async (i: unknown) => { H.sent.push(i); return { ok: true }; } }, on: () => () => {}, activeInterval: () => () => {}, redactWidget: (d: unknown, p: string | undefined) => redactWidgetOutput(d, p, { surface: "dashboard" }) } };
});

const NOW = new Date(2026, 0, 14, 10, 30);
const scopeOf = (ws = "w1", canWrite = true, kind = "workspace") => ({ kind, key: `${kind}:${ws}`, workspaceId: ws, label: { workspace: ws === "w1" ? "Atlas" : "Other" }, role: canWrite ? "member" : "viewer", capabilities: { canRead: true, canWrite, canArrange: canWrite, isPersonal: kind === "personal" }, self: { id: "me", name: "Asha" } });
const link = (title: string, pos: string, o: object = {}) => ({ url: `https://${title.toLowerCase()}.example.com/`, title, name: "Ben", pos, ...o });
const TILE: Instance = { id: "t", ref: { t: "builtin", id: "team-links" }, size: "m" };
let room: FakeRoom, opens: number, failOpen: boolean, options: unknown[], scope: ReturnType<typeof scopeOf>, heard: Set<(s: unknown) => void>;
const must = <T,>(v: T | null | undefined, what = "that"): T => { if (v === null || v === undefined) throw new Error(`no ${what}`); return v; };
const root = document.createElement("div");
document.body.append(root);
let store: Store | undefined;

beforeAll(async () => { await Promise.all([import("../src/ui/TeamLinksEditor"), import("../src/ui/EditWidget")]); });
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  scope = scopeOf(); opens = 0; failOpen = false; heard = new Set(); options = []; H.sent = [];
  room = new FakeRoom(scope);
  H.collab = {
    scope: () => scope, onScope: (f: (s: unknown) => void) => { heard.add(f); return () => { heard.delete(f); }; },
    room: async (name: string, o: object) => {
      if (name !== "team-links") return new Promise(() => {}); // Team today has its own test
      opens++; options.push(o); if (failOpen) throw fail("network_error");
      if (room.closed) { const r = new FakeRoom(scope); r.rows = new Map(room.rows); r.seq = room.seq; room = r; }
      room.readOnly = !scope.capabilities.canWrite; return room;
    },
  };
});
afterEach(() => { vi.restoreAllMocks(); render(null, root); store?.dispose(); store = undefined; modal.value = null; editing.value = null; catalogOpen.value = true; localStorage.clear(); vi.useRealTimers(); });

const mount = async (o: Partial<Parameters<typeof mountLab>[1]> & { team?: boolean } = {}) => {
  vi.spyOn(Store.prototype, "orgWorkspace").mockReturnValue(o.team !== false);
  const m = await mountLab(root, { host: labHost([]), items: [TILE], ...o, mem: o.mem ?? new Map([[TEAM_HIDDEN_KEY, true]]) });
  store = m.store; return m;
};
const tile = () => must(root.querySelector<HTMLElement>('[data-kind="team-links"]'), "tile");
const shown = () => [...tile().querySelectorAll(".tl-link .tl-tx")].map((x) => [...x.children].map((c) => c.textContent).join(" | "));
const sheet = () => must(document.querySelector<HTMLElement>('[role="dialog"]'), "sheet");
const rows = () => [...sheet().querySelectorAll<HTMLElement>(".te-list > li")].map((x) => x.querySelector(".te-t")?.textContent ?? x.textContent);
const field = (name: string) => { const i = sheet().querySelector<HTMLInputElement>(`[name="${name}"]`); if (!i) throw new Error(`no field ${name}`); return i; };
const type = (name: string, v: string) => act(async () => { const i = field(name); i.focus(); i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); });
const submit = async (name: string) => { await act(async () => { field(name).form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); await settle(); };
const now = async (f: () => void) => { await act(async () => f()); await settle(); };
const focus = () => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.getAttribute("name") ?? document.activeElement?.textContent;
const three = () => { room.put("link.a", link("Rota", "1")); room.put("link.b", link("Board", "2")); room.put("link.c", link("Runbook", "3")); };

it("in a personal workspace the tile says where it works, and no room is opened", async () => {
  await mount({ team: false });
  expect(tile().textContent).toContain("Team links show in a team workspace.For links of your own, add Quick links.");
  expect(tile().querySelector(".wg-body button")).toBeNull();
  expect(opens).toBe(0);
});

it("a personal copy in a team workspace says so and opens no room", async () => {
  scope = scopeOf("w1", true, "personal");
  await mount();
  expect(tile().textContent).toContain("Team links are not part of your personal copy.");
  expect(opens).toBe(0);
});

it("empty: one line, one button, and the sheet says whose list it is", async () => {
  await mount();
  expect(tile().textContent).toContain("Keep the links everyone in Atlas needs in one place.");
  expect(options[0]).toMatchObject({ presenceMs: 0 });
  await press("Add a link");
  expect(sheet().textContent).toContain("Everyone in Atlas sees and can change these links.");
  await vi.waitFor(() => expect(focus()).toBe("Web address"));
  await submit("team-link-address");
  expect(sheet().querySelector('[role="alert"]')?.textContent).toBe("Type a web address, like example.com.");
  await type("team-link-address", "javascript:alert(1)"); await submit("team-link-address");
  expect(sheet().querySelector('[role="alert"]')?.textContent).toBe("Type a web address, like example.com.");
  await type("team-link-address", "https://asha:secret@example.com"); await submit("team-link-address");
  expect(sheet().querySelector('[role="alert"]')?.textContent).toContain("has a name or password in it");
  expect(room.writes).toEqual([]);
  await type("team-link-address", "docs.example.com/rota"); await type("team-link-new-title", "  Rota "); await submit("team-link-address");
  expect(room.writes[0]?.value).toEqual({ url: "https://docs.example.com/rota", title: "Rota", name: "Asha", pos: "V" });
  expect(focus()).toBe("Web address");
  expect(field("team-link-address").value).toBe("");
  expect(sheet().querySelector(".te-who")?.textContent).toBe("Added by you, just now.");
  await type("team-link-address", "www.example.org"); await submit("team-link-address");
  expect(rows()).toEqual(["Rota", "example.org"]);
  await press("Done");
  expect(shown()).toEqual(["Rota | docs.example.com", "example.org"]);
});

it("opens links the way Quick links does, shows where each goes, and drops what may not be opened", async () => {
  three();
  room.put("link.d", link("Invoices", "4", { url: "javascript:alert(1)" }));
  room.put("link.e", { app: "core", view: "map", title: "Our map", name: "Ben", pos: "5" });
  room.put("link.f", link("bank.example", "6", { url: "https://elsewhere.test/" }));
  await mount();
  expect(shown()).toEqual(["Rota | rota.example.com", "Board | board.example.com", "Runbook | runbook.example.com", "Our map | Map in Mini", "bank.example | elsewhere.test"]);
  await now(() => tile().querySelector<HTMLElement>(".tl-link")?.click());
  expect(H.sent).toEqual([{ intent: "open.url", data: { url: "https://rota.example.com/" } }]);
});

it("someone else's change is on the tile at once, wherever the widget is", async () => {
  await mount({ items: [TILE, { ...TILE, id: "t2", size: "s" }] });
  expect(opens).toBe(1);
  await now(() => three());
  expect(root.querySelectorAll(".tl-link")).toHaveLength(6);
});

it("by keyboard: move, rename and remove, with the focus kept and a way back", async () => {
  three();
  await mount();
  await press("Edit links");
  await press("Move Runbook up");
  expect(rows()).toEqual(["Rota", "Runbook", "Board"]);
  expect(focus()).toBe("Move Runbook up");
  await press("Move Runbook up");
  expect(focus()).toBe("Move Runbook down");
  expect(room.writes.every((w) => w.id === "place.c")).toBe(true);
  expect(sheet().querySelector(".te-who")?.textContent).toMatch(/^Added by Ben, just now\.$/);
  await press("Edit Rota");
  await vi.waitFor(() => expect(focus()).toBe("New title for Rota"));
  await key(field("team-link-title"), "Escape");
  expect(rows()).toHaveLength(3); // Escape left the box, not the sheet
  expect(focus()).toBe("Edit Rota");
  await press("Edit Rota"); await type("team-link-title", "On call"); await submit("team-link-title");
  expect(focus()).toBe("Edit On call");
  expect(room.get("link.a")).toMatchObject({ by: "ben", value: { title: "Rota" } });
  expect(sheet().textContent).toContain("Added by Ben, just now. Renamed by you, just now.");
  await press("Remove On call");
  expect(rows()).toEqual(["Runbook", expect.stringContaining("On call is removed for everyone."), "Board"]);
  expect(focus()).toBe("Remove Board");
  await key(must(document.activeElement), "z", { ctrlKey: true });
  expect(rows()).toEqual(["Runbook", "On call", "Board"]);
  expect(focus()).toBe("Remove On call");
  expect(sheet().textContent).toContain("Put back by you, just now.");
});

it("Undo keeps what others did meanwhile, and never makes a second one", async () => {
  three();
  await mount();
  await press("Edit links"); await press("Remove Rota");
  await now(() => { room.put("title.a", { title: "Rota 2027", name: "Ben" }); room.put("place.a", { pos: "9" }); });
  await press("Undo removing Rota");
  expect(rows()).toEqual(["Board", "Runbook", "Rota 2027"]);
  await press("Remove Board");
  await now(() => room.put("link.b", link("Board", "2", { back: true })));
  const was = room.get("link.b")?.seq;
  await press("Undo removing Board");
  expect(room.get("link.b")?.seq).toBe(was);
  expect(rows()).toHaveLength(3);
  expect(sheet().querySelector('[role="alert"]')).toBeNull();
});

it("closing the sheet after a removal leaves the Undo in the toast", async () => {
  three();
  await mount();
  await press("Edit links"); await press("Remove Rota"); await press("Done");
  expect(root.querySelector(".mini-toast")?.textContent).toContain("Rota is removed for everyone.");
  await press("Undo");
  expect(shown()[0]).toBe("Rota | rota.example.com");
  expect(root.querySelector(".mini-toast")?.textContent).toContain("Rota is back.");
  expect(root.querySelector(".mini-toast button")).toBeNull();
  await press("Edit links"); await press("Remove Board"); await press("Done");
  await now(() => { must(store).editing.value = true; });
  await key(window, "z", { metaKey: true });
  expect(shown()).toHaveLength(3); // the key does what the toast offers, not the last layout step
});

it("an app or a page of Mini can be a link, and Edit widget leads to the list", async () => {
  await mount({ host: labHost([], { async summary() { return { count: 1, apps: [{ id: "dev.mini.teamboard", name: "Board" }], sessions: null, source: "actions" } as never; } }) });
  await now(() => { editing.value = { id: "t", x: 0, y: 0 }; });
  await press("Edit team links…");
  await now(() => { const s = must(sheet().querySelector("select")); s.value = "dev.mini.teamboard|main"; s.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(sheet().querySelector('[name="team-link-address"]')).toBeNull();
  await submit("team-link-new-title");
  expect(room.writes[0]?.value).toMatchObject({ app: "dev.mini.teamboard", view: "main", title: "Board" });
  expect(shown()).toEqual(["Board | Teamboard in Mini"]);
});

it("a title somebody else gave it meanwhile is not written over unseen", async () => {
  three();
  await mount();
  await press("Edit links"); await press("Edit Rota"); await type("team-link-title", "Mine");
  await now(() => room.put("title.a", { title: "Bens", name: "Ben" }));
  expect(field("team-link-title").value).toBe("Mine");
  await submit("team-link-title");
  expect(sheet().querySelector('[role="alert"]')?.textContent).toBe("Ben just named it “Bens”. Save again to use yours.");
  await submit("team-link-title");
  expect(rows()[0]).toBe("Mine");
  await press("Edit Mine"); await now(() => room.drop("link.a"));
  expect(rows()).toEqual(["Board", "Runbook"]);
  expect(sheet().textContent).toContain("Someone removed the link you were changing.");
  expect(focus()).toBe("Web address");
});

it("the address of a link can be changed: the site shown follows, who did it is said, and the title only when it was the site's own", async () => {
  three(); room.put("link.d", link("docs.example.com", "4", { url: "https://docs.example.com/" }));
  await mount();
  await press("Edit links"); await press("Edit Rota");
  expect(field("team-link-url").getAttribute("aria-label")).toBe("Web address of Rota");
  expect(field("team-link-url").value).toBe("https://rota.example.com/");
  await type("team-link-url", "javascript:alert(1)"); await submit("team-link-url");
  expect(sheet().querySelector('.te-both [role="alert"]')?.textContent).toBe("Type a web address, like example.com.");
  expect(field("team-link-url").getAttribute("aria-invalid")).toBe("true");
  expect(focus()).toBe("Web address of Rota");
  await type("team-link-url", "https://asha:secret@example.com"); await submit("team-link-url");
  expect(sheet().querySelector('.te-both [role="alert"]')?.textContent).toContain("has a name or password in it");
  expect(room.writes).toEqual([]);
  await type("team-link-url", "people.example.org/rota"); await submit("team-link-url");
  expect(room.writes).toEqual([{ id: "url.a", value: { url: "https://people.example.org/rota", name: "Asha" } }]);
  expect(focus()).toBe("Edit Rota");
  expect(sheet().querySelector(".te-row .tl-to")?.textContent).toBe("people.example.org");
  expect(sheet().querySelector(".te-who")?.textContent).toBe("Added by Ben, just now. Address changed by you, just now.");
  await press("Edit docs.example.com"); await type("team-link-url", "wiki.example.com"); await submit("team-link-url");
  expect(rows()).toContain("wiki.example.com");
  // Taken away and put back, it still goes where it went last.
  await press("Remove Rota"); await press("Undo removing Rota"); await press("Done");
  expect(shown()[0]).toBe("Rota | people.example.org");
  await now(() => tile().querySelector<HTMLElement>(".tl-link")?.click());
  expect(H.sent.at(-1)).toEqual({ intent: "open.url", data: { url: "https://people.example.org/rota" } });
});

it("an address somebody else changed meanwhile is not written over unseen, and a title edit leaves it alone", async () => {
  three();
  await mount();
  await press("Edit links"); await press("Edit Rota"); await type("team-link-url", "mine.example.com"); await type("team-link-title", "On call");
  await now(() => room.put("url.a", { url: "https://bens.example.com/", name: "Ben" }));
  expect(field("team-link-url").value).toBe("mine.example.com");
  await submit("team-link-url");
  expect(sheet().querySelector('[role="alert"]')?.textContent).toBe("Ben just changed the address. It now goes to bens.example.com. Save again to use yours.");
  expect(room.writes).toEqual([]);
  await submit("team-link-url");
  expect(room.writes.map((w) => w.id)).toEqual(["url.a", "title.a"]);
  await press("Edit On call"); await type("team-link-title", "Rota");
  await now(() => room.put("url.a", { url: "https://bens.example.com/", name: "Ben" }));
  await submit("team-link-title");
  expect(sheet().querySelector('[role="alert"]')).toBeNull();
  expect(sheet().querySelector(".te-row .tl-to")?.textContent).toBe("bens.example.com");
  expect(room.writes.at(-1)).toMatchObject({ id: "title.a", value: { title: "Rota" } });
});

it("a link to an app has a title to edit and no address", async () => {
  room.put("link.e", { app: "core", view: "map", title: "Our map", name: "Ben", pos: "5" });
  await mount();
  await press("Edit links"); await press("Edit Our map");
  expect(sheet().querySelector('[name="team-link-url"]')).toBeNull();
  await type("team-link-title", ""); await submit("team-link-title");
  expect(rows()).toEqual(["Map"]);
});

it("a viewer opens links and is offered nothing else", async () => {
  scope = scopeOf("w1", false);
  await mount();
  expect(tile().textContent).toContain("No team links yet.Members of the team can add them.");
  await now(() => three());
  expect(shown()).toHaveLength(3);
  expect(tile().querySelectorAll(".wg-body button")).toHaveLength(3);
  await now(() => { modal.value = { t: "team-links" }; });
  expect(sheet().textContent).toContain("Everyone in Atlas sees these links. Only members can change them.");
  expect(sheet().querySelectorAll("input, .te-acts, form")).toHaveLength(0);
});

it("a refused write and a role that changed are said plainly, and nothing typed is lost", async () => {
  await mount();
  await press("Add a link"); await type("team-link-address", "example.com");
  room.refuse = ["collab_forbidden"]; await submit("team-link-address");
  expect(sheet().querySelector('[role="alert"]')?.textContent).toBe("You can no longer change these links, so nothing was saved.");
  expect(field("team-link-address").value).toBe("example.com");
  await now(() => { room.readOnly = true; room.say("access"); });
  expect(sheet().querySelector("form")).toBeNull();
  await now(() => { room.status = "access-removed"; room.say("status"); });
  expect(tile().textContent).toContain("You can't see these team links any more.");
});

it("off screen the room is closed; back on it, it opens again with the list still there", async () => {
  three();
  await mount();
  const first = room;
  await now(() => must(store).setHidden("test", true));
  expect(first.closed).toBe(true);
  expect(shown()).toHaveLength(3);
  await now(() => must(store).setHidden("test", false));
  expect(opens).toBe(2);
  expect(room.closed).toBe(false);
  await now(() => { must(store).editing.value = true; }); await press("Remove Team links");
  expect(room.closed).toBe(true);
  expect(heard.size).toBe(0);
});

it("the last known list shows at once, for the same person in the same team only", async () => {
  three();
  const { mem } = await mount();
  await vi.waitFor(() => expect(mem.get(LINKS_LAST_KEY)).toMatchObject({ scope: "workspace:w1", me: "me" }));
  render(null, root); store?.dispose();
  room = new FakeRoom(scope); failOpen = true;
  await mount({ mem });
  expect(shown()).toHaveLength(3);
  expect(tile().textContent).toContain("This is the list as you last saw it.");
  failOpen = false; room.put("link.z", link("Fresh", "1"));
  await press("Try again");
  expect(shown()).toEqual(["Fresh | fresh.example.com"]);
  render(null, root); store?.dispose();
  scope = { ...scopeOf(), self: { id: "ben", name: "Ben" } }; failOpen = true;
  await mount({ mem });
  expect(tile().textContent).toContain("Team links could not be opened.");
});

it("offline: says so, keeps the list, and tells what never arrived", async () => {
  three();
  await mount();
  await now(() => { room.status = "offline"; room.say("status"); });
  expect(tile().querySelector('[role="status"]')?.textContent).toBe("Offline. This is the list as you last saw it.");
  await now(() => { room.kept = [{ op: "set", id: "link.q", value: link("Lost", "7") }]; room.say("unsent"); });
  expect(must(store).toastText.value).toBe("“Lost” did not reach your team, so it is not in Team links. Add it again.");
  expect(room.dropped).toBe(1);
});

it("another workspace shows its own list, never the last one's", async () => {
  three();
  await mount();
  scope = scopeOf("w2");
  const old = room; old.closed = true; room = new FakeRoom(scope); room.put("link.o", link("Other", "1"));
  await now(() => { for (const f of heard) f(scope); });
  expect(shown()).toEqual(["Other | other.example.com"]);
});

it("long titles and right-to-left names keep to their own line", async () => {
  room.put("link.a", link("x".repeat(500), "1", { url: `https://${"long-".repeat(10)}a.example.com/` }));
  room.put("link.b", link("דוח חודשי", "2", { url: "https://docs.example.com/" }));
  await mount();
  const t = [...tile().querySelectorAll<HTMLElement>(".tl-t")];
  expect(t[0]?.textContent).toHaveLength(80);
  expect(t[1]?.getAttribute("dir")).toBe("auto");
  expect(tile().querySelector(".tl-to")?.textContent).toMatch(/^….*a\.example\.com$/);
});

it("the catalog offers it with a team only, and counts it as new only there", async () => {
  localStorage.setItem(NEW_WIDGETS_KEY, JSON.stringify({ "b:greeting": 0, "b:needs-you": 0, "b:activity": 0, "b:links": 0, "b:clock": 0, "b:summary": 0, "b:today": 0 }));
  await mount({ team: false, items: [] });
  await now(() => { must(store).editing.value = true; });
  await vi.waitFor(() => expect(root.querySelector(".cat-card")).toBeTruthy());
  expect(button("Add Team links")).toBeUndefined();
  expect([...root.querySelectorAll(".cat .chip, .cat button")].some((b) => b.textContent?.startsWith("New"))).toBe(false);
  render(null, root); store?.dispose();
  await mount({ items: [] });
  await now(() => { must(store).editing.value = true; });
  await press("Add Team links");
  expect(tile().textContent).toContain("Keep the links everyone in Atlas needs in one place.");
  expect(root.querySelector('[data-entry="b:team-links"]')?.getAttribute("aria-label")).toContain(", new");
});

it("the gallery's preview says what it is for and opens no room", async () => {
  await mount({ items: [] });
  await now(() => { modal.value = { t: "gallery" }; });
  await vi.waitFor(() => expect(button(/^Team links/)).toBeTruthy());
  await settle();
  await press(/^Team links/);
  await vi.waitFor(() => expect(sheet().textContent).toContain("The links your team keeps together show here."));
  expect(opens).toBe(0);
});
