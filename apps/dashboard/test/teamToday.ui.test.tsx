// @vitest-environment happy-dom
// Team today on the real App, over a small stand-in room (test/two-people.integration.test.tsx runs it on a real Portal).
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { TEAM_HIDDEN_KEY, dayEnd } from "../src/core/teamToday";
import { Store } from "../src/store";
import { audience } from "../src/ui/Redacted";
import { button, decl, key, labHost, mountLab, press, settle } from "./labKit";

type Entry = { id: string; value: unknown; seq: number; by: string; at: number; pending?: true };
const fail = (code: string) => Object.assign(new Error(code), { collabCode: code });
class FakeRoom {
  rows = new Map<string, Entry>(); peers: unknown[] = []; readOnly = false; status = "live"; closed = false; seq = 1;
  refuse: string[] = []; writes: unknown[] = []; removed: string[] = []; kept: unknown[] = []; dropped = 0;
  private subs = new Map<string, Set<(e: unknown) => void>>();
  constructor(readonly scope: Record<string, unknown>) {}
  entries() { return [...this.rows.values()]; }
  get(id: string) { return this.rows.get(id); }
  arrangement() { return {}; }
  presence() { return this.peers; }
  unsent() { return this.kept; }
  async discardUnsent() { this.kept = []; this.dropped++; }
  subscribe(t: string, f: (e: unknown) => void) { const s = this.subs.get(t) ?? new Set(); this.subs.set(t, s); s.add(f); return () => { s.delete(f); }; }
  setPresence() {}
  say(t: string, e: unknown = { joined: [] }) { for (const f of this.subs.get(t) ?? []) f(e); }
  put(id: string, value: unknown, by = id, at = Date.now()) { this.rows.set(id, { id, value, by, at, seq: ++this.seq }); this.say("change"); }
  async update(id: string, value: unknown) {
    const no = this.refuse.shift(); if (no) throw fail(no);
    this.writes.push(value); this.put(id, structuredClone(value));
    return this.rows.get(id);
  }
  async remove(id: string) { const no = this.refuse.shift(); if (no) throw fail(no); this.removed.push(id); this.rows.delete(id); this.say("change"); }
  close() { this.closed = true; this.status = "closed"; }
}
const H = vi.hoisted(() => ({ aud: {} as Record<string, unknown>, collab: undefined as unknown }));
vi.mock("@mini/sdk", async () => {
  const { redactWidgetOutput } = await import("@mini/types/redaction");
  return { mini: { get audience() { return H.aud; }, get collab() { return H.collab; }, on: () => () => {}, activeInterval: () => () => {}, redactWidget: (d: unknown, p: string | undefined) => redactWidgetOutput(d, p, { ...H.aud, surface: "dashboard" }) } };
});

const NOW = new Date(2026, 0, 14, 10, 30);
const line = (text: string, name = "Ben", now = NOW.getTime()) => ({ text, name, until: dayEnd(now) });
const scopeOf = (ws = "w1", canWrite = true, kind = "workspace") => ({ kind, key: `${kind}:${ws}`, workspaceId: ws, label: { workspace: ws === "w1" ? "Studio" : "Other" }, role: canWrite ? "member" : "viewer", capabilities: { canRead: true, canWrite, canArrange: canWrite, isPersonal: kind === "personal" }, self: { id: "me", name: "Asha" } });
let room: FakeRoom, rooms: FakeRoom[], opens: number, failOpen: boolean, scope: ReturnType<typeof scopeOf>;
let heard: Set<(s: unknown) => void>;
const root = document.createElement("div");
document.body.append(root);
let store: Store | undefined;

beforeAll(async () => { await import("../src/ui/TeamToday"); });
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  scope = scopeOf(); rooms = []; opens = 0; failOpen = false; heard = new Set();
  room = new FakeRoom(scope);
  H.collab = {
    scope: () => scope, onScope: (f: (s: unknown) => void) => { heard.add(f); return () => { heard.delete(f); }; },
    room: async (name: string) => { if (name !== "team-today") return new Promise(() => {}); /* notices have their own test */ opens++; if (failOpen) throw fail("network_error"); const r = opens === 1 ? room : new FakeRoom(scope); r.readOnly = !scope.capabilities.canWrite; rooms.push(r); return r; },
  };
});
afterEach(() => { vi.restoreAllMocks(); render(null, root); store?.dispose(); store = undefined; H.aud = {}; audience.value = {}; vi.useRealTimers(); });

const mount = async (o: Partial<Parameters<typeof mountLab>[1]> & { team?: boolean } = {}) => {
  const spy = vi.spyOn(Store.prototype, "orgWorkspace").mockReturnValue(o.team !== false);
  try { const m = await mountLab(root, { host: labHost([]), ...o }); store = m.store; return m; } finally { if (o.team === false) spy.mockRestore(); }
};
const card = () => root.querySelector<HTMLElement>('[data-testid="team-today"]');
const box = () => { const i = card()?.querySelector<HTMLInputElement>(".tt-in"); if (!i) throw new Error("no box"); return i; };
const type = (v: string) => act(async () => { const i = box(); i.focus(); i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); });
const tick = async (d: Date) => { vi.setSystemTime(d); await act(async () => { if (store) store.minute.value = d.getTime(); }); await settle(); };
const rows = () => [...(card()?.querySelectorAll(".tt-line") ?? [])].map((x) => x.textContent);

it("a personal workspace shows nothing and opens no room", async () => {
  await mount({ team: false });
  expect(card()).toBeNull();
  expect(opens).toBe(0);
});

it("a personal copy in a team workspace shows nothing either", async () => {
  scope = scopeOf("w1", true, "personal");
  await mount();
  expect(card()).toBeNull();
  expect(opens).toBe(0);
});

it("nobody wrote: one box and its menu, and nothing about who has not", async () => {
  room.peers = [{ id: "ben", name: "Ben", role: "member", hue: 1, session: "s" }];
  await mount();
  expect(box().placeholder).toBe("What are you on today?");
  expect(card()?.querySelector(".tt-title")).toBeNull();
  expect(card()?.querySelectorAll("button")).toHaveLength(1);
  expect(card()?.textContent).not.toContain("Ben");
});

it("by keyboard: write, Enter saves, edit in place, Escape leaves it, clearing it removes it", async () => {
  await mount();
  await type("  Release   notes ");
  expect(card()?.querySelector(".tt-hint")?.textContent).toBe("Everyone in Studio sees your line until midnight, and whether your Dashboard is open.");
  await key(box(), "Enter", { isComposing: true });
  expect(room.writes).toEqual([]);
  await key(box(), "Enter");
  expect(room.writes).toEqual([line("Release notes", "Asha")]);
  expect(store?.announce.value).toBe("Saved. Everyone in Studio can see it.");
  const mine = card()?.querySelector<HTMLElement>(".tt-mine");
  expect(mine?.textContent).toContain("Release notes");
  expect(document.activeElement).toBe(mine);
  await act(async () => mine?.click()); await settle();
  expect(document.activeElement).toBe(box());
  await type("Something else");
  await key(box(), "Escape");
  expect(card()?.querySelector(".tt-mine")?.textContent).toContain("Release notes");
  expect(document.activeElement?.className).toBe("tt-mine");
  await press(/Edit your line/);
  await type("");
  await key(box(), "Enter");
  expect(room.removed).toEqual(["me"]);
  expect(document.activeElement).toBe(box());
  expect(box().value).toBe("");
});

it("the menu takes the line away too, and the keyboard goes to the box", async () => {
  room.put("me", line("Release notes", "Asha"));
  await mount();
  await press("More for Team today");
  await act(async () => { [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => x.textContent === "Remove my line")?.click(); }); await settle();
  expect(room.removed).toEqual(["me"]);
  expect(document.activeElement).toBe(box());
});

it("offline, taking the line away is said to wait", async () => {
  room.put("me", line("Release notes", "Asha"));
  await mount();
  await act(async () => { room.status = "offline"; room.say("status"); }); await settle();
  await press("More for Team today");
  await act(async () => { [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => x.textContent === "Remove my line")?.click(); }); await settle();
  expect(store?.announce.value).toBe("Your line is removed. It is sent when Mini is back online.");
});

it("others' lines arrive while a line is being written, and the box keeps its words and focus", async () => {
  await mount();
  await type("Half a thou");
  const i = box();
  await act(async () => room.put("ben", line("Invoices"), "ben", NOW.getTime() - 3_600_000));
  await settle();
  expect(rows()).toHaveLength(1);
  expect(rows()[0]).toMatch(/^BenInvoices.*9:30/);
  expect(card()?.querySelector(".tt-title")?.textContent).toBe("Team today");
  expect(box()).toBe(i);
  expect(document.activeElement).toBe(i);
  expect(i.value).toBe("Half a thou");
  await act(async () => { room.peers = [{ id: "ben", name: "Ben", role: "member", hue: 1, session: "s" }]; room.say("presence"); });
  expect(rows()[0]).toContain("Here now");
});

it("leaves out a line under someone else's name, and bad data", async () => {
  await mount();
  await act(async () => { room.put("ben", line("Not me"), "mallory"); room.put("cy", { text: 4 }); room.put("dee", line("x".repeat(900), "D".repeat(300))); });
  await settle();
  expect(rows()).toHaveLength(1);
  expect(card()?.querySelector(".tt-line .tt-text")?.textContent).toHaveLength(140);
  expect(card()?.querySelector(".tt-line .tt-name")?.textContent).toHaveLength(64);
});

it("many people: six, and Show all", async () => {
  for (let n = 0; n < 9; n++) room.put(`p${n}`, line(`Job ${n}`, `P${n}`), `p${n}`, NOW.getTime() - n * 1000);
  await mount();
  expect(rows()).toHaveLength(6);
  await press("Show all 9");
  expect(rows()).toHaveLength(9);
  expect(button("Show fewer")?.getAttribute("aria-expanded")).toBe("true");
});

it("the next day: every line is gone and only my own entry is taken away", async () => {
  room.put("me", line("Release notes", "Asha")); room.put("ben", line("Invoices"));
  await mount();
  expect(rows()).toHaveLength(1);
  await tick(new Date(2026, 0, 15, 0, 1));
  expect(rows()).toHaveLength(0);
  expect(box().value).toBe("");
  expect(room.removed).toEqual(["me"]);
});

it("refused, or offline: the words stay in the box with a sentence, and can be saved again", async () => {
  await mount();
  room.refuse = ["collab_forbidden"];
  await type("Release notes"); await press("Save");
  expect(card()?.querySelector('[role="alert"]')?.textContent).toBe("You can no longer add a line here, so it was not saved.");
  expect(box().value).toBe("Release notes");
  expect(document.activeElement).toBe(box());
  await press("Save");
  expect(room.writes).toHaveLength(1);
  await act(async () => { const e = room.rows.get("me"); if (e) e.pending = true; room.status = "offline"; room.say("status"); room.say("change"); }); await settle();
  expect(card()?.textContent).toContain("Sent when Mini is back online");
});

it("my other window wrote first: the words typed last are kept", async () => {
  await mount();
  room.refuse = ["collab_conflict"];
  await type("Release notes"); await press("Save");
  expect(room.writes).toEqual([line("Release notes", "Asha")]);
});

it("words the team never got come back to the box, once", async () => {
  room.kept = [{ id: "me", op: "set", value: line("Release notes", "Asha"), code: "room_changed", at: 1 }];
  await mount();
  expect(box().value).toBe("Release notes");
  expect(card()?.querySelector('[role="alert"]')?.textContent).toContain("did not reach your team");
  expect(room.dropped).toBe(1);
});

it("a viewer reads the lines, has no box, and sees nothing when there is nothing to read", async () => {
  scope = scopeOf("w1", false);
  await mount();
  expect(card()).toBeNull();
  await act(async () => room.put("ben", line("Invoices"))); await settle();
  expect(card()?.querySelector("input")).toBeNull();
  expect(card()?.textContent).toContain("You can view this. Only members can add a line.");
  expect(rows()).toHaveLength(1);
  await press("More for Team today");
  expect([...document.querySelectorAll('[role="menuitem"]')].map((x) => x.textContent)).toEqual(["Hide Team today"]);
});

it("hidden for this person: the room closes, it stays hidden, and Edit has the way back", async () => {
  const m = await mount();
  await press("More for Team today");
  await act(async () => { [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => x.textContent === "Hide Team today")?.click(); }); await settle();
  expect(card()).toBeNull();
  expect(room.closed).toBe(true);
  expect(m.mem.get(TEAM_HIDDEN_KEY)).toBe(true);
  expect(document.activeElement?.textContent).toBe("Edit");
  render(null, root); store?.dispose();
  await mount({ mem: m.mem });
  expect(card()).toBeNull();
  expect(opens).toBe(1);
  await press("Edit"); await press("More");
  await act(async () => { [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => x.textContent === "Show Team today")?.click(); }); await settle();
  expect(card()).not.toBeNull();
  expect(m.mem.get(TEAM_HIDDEN_KEY)).toBe(false);
});

it("another workspace while a line is typed: the old room closes and the words do not follow", async () => {
  await mount();
  await type("Only for Studio");
  scope = scopeOf("w2");
  await act(async () => { for (const f of heard) f(scope); }); await settle();
  expect(rooms[0]?.closed).toBe(true);
  expect(opens).toBe(2);
  expect(box().value).toBe("");
  await type("For Other"); await press("Save");
  expect(rooms[0]?.writes).toEqual([]);
  expect(rooms[1]?.writes).toHaveLength(1);
});

it("a room that cannot open says so and can be tried again", async () => {
  failOpen = true;
  await mount();
  expect(card()?.textContent).toContain("Team today could not be opened.");
  failOpen = false;
  await press("Try again");
  expect(box()).toBeTruthy();
});

it("waits behind one button while the setup checklist shows, and never shows while presenting", async () => {
  await mount({ setup: true });
  expect(card()).toBeNull();
  expect(opens).toBe(0);
  await press("Show Team today");
  expect(document.activeElement).toBe(box());
  await act(async () => { H.aud = { presenting: true }; audience.value = H.aud; }); await settle();
  expect(card()).toBeNull();
});

it("the team's shared events still to come, from Schedule, each opening it; private ones never", async () => {
  const h = labHost([decl("dev.mini.schedule", "next")]);
  h.answers["schedule.events.list.v1"] = { events: [{ title: "A private event", start: "2026-01-14T11:00", busy: true }, { id: "e", title: "Design review", start: "2026-01-14T15:00", kind: "review", answers: { coming: ["Ben"], late: ["Ben, about 10 min"] } }], truncated: false };
  await mount({ host: h });
  const part = () => card()?.querySelector(".tt-next");
  expect(part()?.textContent).toMatch(/Together today.*3:00.*Design reviewLate: Ben, about 10 min/);
  expect(part()?.textContent).not.toContain("private");
  expect(h.reads.find((r) => r.action === "schedule.events.list.v1")?.input).toEqual({ from: "2026-01-14", to: "2026-01-14", limit: 100 });
  expect(room.writes).toEqual([]);
  await press(/Design review/);
  expect(h.opened.at(-1)).toMatchObject({ app: "dev.mini.schedule", view: "main" });
  await tick(new Date(2026, 0, 14, 15, 1));
  expect(part()?.textContent).toContain("Late: Ben"); // it has begun, and Ben is still on the way
  await tick(new Date(2026, 0, 14, 15, 11));
  expect(part()).toBeNull();
});

it("a Schedule that refuses or is not installed is left out without a word", async () => {
  const h = labHost([decl("dev.mini.schedule", "next")]);
  h.answers["schedule.events.list.v1"] = new Error("no");
  await mount({ host: h });
  expect(card()?.querySelector(".tt-next")).toBeNull();
  expect(card()?.querySelector('[role="alert"]')).toBeNull();
});

it("sits under the wrap-up card (Labs), and stays while the layout is edited", async () => {
  vi.setSystemTime(new Date(2026, 0, 14, 17));
  await import("../src/ui/WrapUpCard");
  await mount({ settings: { labsWrapup: true } });
  const wrap = root.querySelector('[data-testid="wrapup"]');
  expect(wrap && card() && wrap.compareDocumentPosition(card() as Node) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  await type("Half a thou");
  await press("Edit");
  expect(box().value).toBe("Half a thou");
  await key(box(), "e");
  expect(store?.editing.value).toBe(true);
});
