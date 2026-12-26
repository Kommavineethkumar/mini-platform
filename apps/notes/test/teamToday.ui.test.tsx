// @vitest-environment happy-dom
// A team note for today (labs) in the Notes view. The rooms are the SDK's own; the portal is a small stand-in that keeps the real
// one's rule for a write with `ifSeq` (crates/mini-portal/src/service/collab.rs): refused, with what is there, unless the entry
// is at that version, and an entry that is gone counts as 0. With two real people: teamToday.two-people.integration.test.tsx.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { showWords } from "./showWords";
import { capabilitiesFor, collabScopeKey, personalCollabScope, type CollabRole, type CollabScope, type WireOp } from "@mini/types";

const mocks = vi.hoisted(() => ({
  collab: undefined as unknown, settings: {} as Record<string, unknown>, cbs: new Set<(s: Record<string, unknown>) => void>(),
  api: { list: vi.fn(async () => [] as unknown[]), trash: vi.fn(async () => []), search: vi.fn(async () => []), create: vi.fn(), update: vi.fn(), remove: vi.fn(), revisions: vi.fn(async () => []) },
}));
vi.mock("../src/api", () => ({ api: mocks.api, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<typeof import("@mini/sdk")>()),
  mini: {
    context: { workspace: "ws_1", account: "acc_1" }, get collab() { return mocks.collab; }, get settings() { return mocks.settings; },
    request: vi.fn(async () => ({})), kv: { get: async () => undefined, set: async () => {}, delete: async () => {}, list: async () => [] }, view: { params: {}, slot: "pane" },
    on: (name: string, cb: (s: Record<string, unknown>) => void) => { if (name !== "settings") return () => {}; mocks.cbs.add(cb); return () => mocks.cbs.delete(cb); },
    handle: () => () => {}, sidebar: { on: () => () => {} }, ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() },
  },
}));
import { createCollabRoom, type CollabDriver, type CollabDriverContext, type CollabDriverEvent, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import type { NotesArrangement, NotesRoom } from "../src/collab";
import type { Note } from "../src/core";
import { dayOf, dayTitle } from "../src/today/model";
import { teamDayId } from "../src/today/team";
import { startTeamDay } from "../src/today/useTeamToday";

globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const copy = <V,>(v: V): V => JSON.parse(JSON.stringify(v));

function portal() {
  let head = 0;
  const rows = new Map<string, { value: unknown; seq: number; tomb: boolean }>();
  const log: WireOp[] = [], refused: string[] = [];
  const members = new Set<(m: CollabDriverEvent) => void>();
  let hold: Promise<void> | null = null;
  return {
    log, refused, text: (id: string) => { const r = rows.get(id); return r && !r.tomb ? (r.value as Note).text : undefined; },
    /** Writes wait until the answer is called: everyone has pressed by then. */
    holdAll() { let go = () => {}; hold = new Promise((r) => { go = () => { hold = null; r(); }; }); return () => go(); },
    status(status: "offline" | "live") { for (const m of members) m({ k: "status", status }); },
    driver: (ctx: CollabDriverContext): CollabDriver => {
      const mine = new Set<(m: CollabDriverEvent) => void>();
      const hear = (m: CollabDriverEvent) => mine.forEach((cb) => { cb(copy(m)); });
      members.add(hear);
      return {
        load: async () => ({ ops: copy(log), head }),
        async send(ops) {
          if (hold) await hold;
          const applied: { i: number; seq: number }[] = [], rejected: { i: number; code: string; current?: never }[] = [], done: WireOp[] = [];
          ops.forEach((op, i) => {
            if (op.op === "arr") return;
            const cur = rows.get(op.id), live = cur && !cur.tomb ? cur.seq : 0;
            if (op.ifSeq !== undefined && op.ifSeq !== live) { refused.push(op.id); rejected.push({ i, code: "conflict", ...(cur ? { current: copy({ value: cur.value, seq: cur.seq, by: "x", at: 1, ...(cur.tomb ? { tomb: true } : {}) }) as never } : {}) }); return; }
            const { ifSeq: _, ...rest } = copy(op) as WireOp & { ifSeq?: number }, seq = ++head;
            rows.set(op.id, { value: op.op === "set" ? copy(op.value) : null, seq, tomb: op.op === "del" });
            done.push({ ...rest, seq } as WireOp); applied.push({ i, seq });
          });
          log.push(...done);
          for (const m of members) if (m !== hear && done.length) m({ k: "ops", head, session: ctx.session, ops: done, origin: "remote" });
          return { head, applied, rejected };
        },
        presence() {}, listen(cb) { mine.add(cb); return () => { mine.delete(cb); }; }, close() { members.delete(hear); },
      };
    },
  };
}
let net: ReturnType<typeof portal>;
const teamScope = (role: CollabRole, self: { id: string; name: string }): CollabScope => {
  const ids = { account: "acc_1", orgId: "org_1", workspaceId: "ws_1" };
  return { kind: "workspace", key: collabScopeKey("workspace", ids), ...ids, label: { workspace: "Studio", org: "Acme" }, role, capabilities: capabilitiesFor(role, "workspace"), self };
};
function collabOf(scope: CollabScope): MiniCollab {
  const store = new Map<string, unknown>();
  const kv = { get: async (k: string) => copy(store.get(k) ?? null) ?? undefined, set: async (k: string, v: unknown) => { store.set(k, copy(v)); }, delete: async (k: string) => { store.delete(k); }, list: async (p = "") => [...store.keys()].filter((k) => k.startsWith(p)) };
  const host: CollabHost = { kv: kv as unknown as CollabHost["kv"], scope: () => scope, onScope: () => () => {}, workspace: () => "ws_1", appId: () => "dev.mini.notes" };
  return {
    scope: () => scope, teamScope: () => scope, onScope: () => () => {}, setMode: vi.fn(),
    room: ((name: string, opts: CollabRoomOptions<unknown> = {}) => createCollabRoom(host, name, opts.scope === "personal" ? opts : { ...opts, driver: net.driver })) as MiniCollab["room"],
  };
}
const rooms: NotesRoom[] = [];
const teammate = async (name = "Ben", role: CollabRole = "member") => {
  const r = await collabOf(teamScope(role, { id: `usr_${name}`, name })).room<Note, NotesArrangement>("notes") as NotesRoom;
  rooms.push(r); return r;
};

const host = document.createElement("div");
document.body.append(host);
/** Waits as a page does, drawing as it goes: inside `act` nothing is drawn until the end, so the keyboard would find no text box. */
const tick = async (ms = 30) => { await new Promise((r) => setTimeout(r, ms)); await act(() => {}); };
const mount = async (role: CollabRole = "member", settings: Record<string, unknown> = { labsTeamToday: true, labsToday: true }) => {
  mocks.settings = settings; mocks.collab = collabOf(teamScope(role, { id: "usr_asha", name: "Asha" }));
  await act(async () => { render(<App />, host); }); await tick();
};
const flip = async (on: boolean) => { mocks.settings = { labsTeamToday: on }; await act(async () => { for (const cb of [...mocks.cbs]) cb(mocks.settings); }); await tick(); };
const back = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return dayOf(d); };
const TODAY = back(0), ID = teamDayId(TODAY), T = `${dayTitle(TODAY)}\n\n`;
const note = (id: string, text: string): Note => ({ id, text, pinned: false, createdAt: 1, updatedAt: 1 });
const way = () => host.querySelector<HTMLButtonElement>(".day-way button");
const strip = () => host.querySelector<HTMLElement>(".day-strip");
const button = (name: string) => [...(strip()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name);
const press = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); await tick(); };
const box = () => { const ta = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Note text"]'); if (!ta) throw new Error("no note is open"); return ta; };
const type = async (text: string) => { const ta = box(); ta.value = text; await act(async () => { ta.dispatchEvent(new Event("input", { bubbles: true })); }); };
const said = () => host.querySelector(".day-said")?.textContent;

beforeEach(() => { net = portal(); });
afterEach(() => { render(null, host); for (const r of rooms.splice(0)) r.close(); mocks.collab = undefined; vi.clearAllMocks(); });

describe("the switch", () => {
  it("off: nothing new, the personal lab on or not; on: one Today, not two", async () => {
    await (await teammate()).update(ID, note(ID, `${T}- Ben: copy`));
    await mount("member", { labsToday: true });
    expect(host.querySelectorAll(".item")).toHaveLength(1);
    await press(host.querySelector(".item"));
    expect(way()).toBeNull(); expect(strip()).toBeNull();
    const ta = box();
    await type(`${T}- Ben: copy\nMine`);
    await flip(true);
    expect(host.querySelectorAll(".day-way")).toHaveLength(1);
    expect(strip()).not.toBeNull();
    expect(box()).toBe(ta); expect(ta.value).toBe(`${T}- Ben: copy\nMine`);
    await flip(false);
    expect(way()).toBeNull(); expect(strip()).toBeNull();
    expect(box().value).toBe(`${T}- Ben: copy\nMine`);
  });
  it("a personal workspace has the personal lab's Today and never this one", async () => {
    mocks.settings = { labsTeamToday: true };
    mocks.collab = { ...collabOf(personalCollabScope("ws_1")) };
    await act(async () => { render(<App />, host); }); await tick();
    expect(way()).toBeNull();
  });
});

describe("Today", () => {
  it("makes the day's note once, ready to write in, and opens it after that", async () => {
    await mount();
    await press(way());
    expect(net.text(ID)).toBe(T);
    await vi.waitFor(() => expect(document.activeElement).toBe(box()));
    expect(box().selectionStart).toBe(T.length);
    await press(way());
    expect(net.log).toHaveLength(1);
    expect(way()?.getAttribute("aria-current")).toBe("page");
  });

  it("two people pressing at the same moment land in one note", async () => {
    const ben = await teammate();
    await mount();
    const go = net.holdAll();
    const his = startTeamDay(ben, TODAY);
    await press(way());
    expect(host.querySelector("textarea")).toBeNull();
    go(); await tick();
    expect(await his).toMatchObject({ id: ID });
    expect(net.log.map((op) => op.op === "set" && op.id)).toEqual([ID]);
    expect(net.refused).toEqual([ID]);
    expect(box().value).toBe(T);
    expect(host.querySelector('[data-testid="conflict-banner"]')).toBeNull();
    expect(host.querySelectorAll(".item")).toHaveLength(1);
  });

  it("a press that arrives after words were written keeps them, and shows them", async () => {
    const ben = await teammate();
    await mount();
    const go = net.holdAll();
    // Ben's press and his first words reach the portal ahead of this one, which was made when there was no note yet.
    const his = ben.update(ID, note(ID, `${T}- Ben: copy is ready`), { ifSeq: 0 });
    await press(way());
    go(); await his; await tick();
    expect(net.refused).toEqual([ID]);
    expect(net.text(ID)).toBe(`${T}- Ben: copy is ready`);
    expect(box().value).toBe(`${T}- Ben: copy is ready`);
    // The end of the note is Ben's line, so the caret is not put there.
    expect(document.activeElement).not.toBe(box());
  });

  it("after someone deleted today's note, starts an empty one", async () => {
    const ben = await teammate();
    await ben.update(ID, note(ID, `${T}old`));
    await mount();
    await press(way());
    await ben.remove(ID); await tick();
    expect(host.querySelector("textarea")).toBeNull();
    await press(way());
    expect(net.text(ID)).toBe(T);
    expect(box().value).toBe(T);
  });

  it("view only: opens the note when there is one, and says so when there is not", async () => {
    const ben = await teammate();
    await mount("viewer");
    await press(way());
    expect(said()).toContain("No note for today yet");
    expect(net.log).toHaveLength(0);
    await ben.update(ID, note(ID, `${T}- Ben: copy`)); await tick();
    expect(said()).toBeUndefined();
    await press(way());
    await showWords(host);
    expect(box().value).toBe(`${T}- Ben: copy`);
    expect(button("Write my line")).toBeUndefined();
  });

  it("offline: makes nothing and says why; a note already on this device opens", async () => {
    const ben = await teammate();
    await mount();
    await act(async () => { net.status("offline"); }); await tick();
    await press(way());
    expect(said()).toContain("You are offline");
    expect(net.log).toHaveLength(0);
    await act(async () => { net.status("live"); }); await tick();
    await ben.update(ID, note(ID, `${T}- Ben: copy`)); await tick();
    await act(async () => { net.status("offline"); }); await tick();
    await press(way());
    expect(box().value).toBe(`${T}- Ben: copy`);
  });
});

describe("the strip", () => {
  it("Write my line puts my name at the end, the caret after it; then it goes back to that line", async () => {
    const ben = await teammate();
    await ben.update(ID, note(ID, `${T}- Ben: copy`));
    await mount();
    await press(way());
    await press(button("Write my line"));
    expect(box().value).toBe(`${T}- Ben: copy\n- Asha: `);
    expect(document.activeElement).toBe(box());
    expect(box().selectionStart).toBe(box().value.length);
    await type(`${T}- Ben: copy\n- Asha: pictures`);
    await vi.waitFor(() => expect(net.text(ID)).toBe(`${T}- Ben: copy\n- Asha: pictures`), 2000);
    await ben.update(ID, note(ID, `${T}- Ben: copy\n- Asha: pictures\n- Priya: away`)); await tick();
    await press(button("Go to my line"));
    expect(box().value.slice(0, box().selectionStart)).toBe(`${T}- Ben: copy\n- Asha: pictures`);
    expect(net.text(ID)).toBe(`${T}- Ben: copy\n- Asha: pictures\n- Priya: away`);
  });

  it("two people adding their line at once both keep it", async () => {
    const ben = await teammate();
    await ben.update(ID, note(ID, T));
    await mount();
    await press(way());
    const seen = ben.get(ID)?.seq;
    await press(button("Write my line"));
    await type(`${box().value}pictures`);
    await ben.update(ID, note(ID, `${T}- Ben: copy`), { ifSeq: seen });
    await vi.waitFor(() => expect(net.text(ID)).toBe(`${T}- Ben: copy\n- Asha: pictures`), 2500);
    expect(box().value).toBe(`${T}- Ben: copy\n- Asha: pictures`);
  });

  it("from Preview, goes to where it can be written", async () => {
    await mount();
    await press(way());
    await press([...host.querySelectorAll("button, [role=radio], [role=tab]")].find((b) => b.textContent === "Preview"));
    expect(host.querySelector('textarea[aria-label="Note text"]')).toBeNull();
    await press(button("Write my line"));
    expect(box().value).toBe(`${T}- Asha: `);
  });

  it("says what the last day left open and opens that note; nothing is moved. The arrows walk the days", async () => {
    const ben = await teammate(), y = teamDayId(back(1)), older = teamDayId(back(3)), next = teamDayId(back(-1));
    await ben.update(y, note(y, "Day\n\n- [ ] Milk\n- [x] Post\n- [ ] Bread"));
    await ben.update(older, note(older, "Older\n\n- [ ] Not counted"));
    await ben.update(next, note(next, "Further east"));
    await ben.update(ID, note(ID, T));
    await mount();
    const writes = net.log.length;
    await press(way());
    expect(strip()?.querySelector(".day-words")?.textContent).toBe("2 to-dos left open yesterday");
    await press(button("Next day"));
    expect(strip()?.textContent).toContain("Tomorrow");
    expect(button("Write my line")).toBeUndefined();
    await press(button("Previous day"));
    await press(button("Open that note"));
    expect(box().value).toContain("Milk");
    expect(strip()?.textContent).toContain("Yesterday");
    expect(button("Write my line")).toBeUndefined();
    expect(net.log).toHaveLength(writes);
  });
});
