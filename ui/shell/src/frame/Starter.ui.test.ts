// @vitest-environment happy-dom
// Starting a place with a set, end to end in the shell against a small stand-in for the Portal: the offer on Home, the dialog, what
// is written and where, taking it out again, what somebody has worked on, a teammate at the same moment, a failure half way, a
// viewer, and the command bar. starters.e2e.test.ts does the same against the real Portal with two people.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { discussionEntryId } from "@mini/types/itemDiscussion";
import { apps, contexts, eventTaps, layout, status, toasts } from "../state/store";
import { closeStarters, lastMade, resetStartersForTests, starterOffer, starterSheet } from "../state/starters";
import { resetShelfForTests } from "../state/teamShelf";
import { paletteCommands, runCommand } from "./commands";
import { StarterCard } from "./StarterCard";
import { StarterDialog } from "./StarterDialog";

const BOARD = "dev.mini.teamboard", NOTES = "dev.mini.notes", SCHEDULE = "dev.mini.schedule", CANVAS = "dev.mini.canvas";
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not there"); return v; };

type Op = { op: string; id?: string; key?: string; value?: unknown; ifSeq?: number };
type Entry = { value: unknown; seq: number; by: string };
type Task = { id: string; title: string; due?: string; updatedAt: number; commentCount: number };
const portal = vi.hoisted(() => ({
  rooms: new Map<string, { head: number; entries: Map<string, Entry>; arrangement: Record<string, unknown> }>(),
  tasks: [] as Task[], calls: [] as string[], n: 0, down: "" as string | RegExp, viewer: false, before: null as null | ((path: string) => void),
}));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const json = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
  const fail = (what: string) => { if (portal.down && (typeof portal.down === "string" ? what.includes(portal.down) : portal.down.test(what))) throw new m.HostError(502, { code: "upstream_error", message: "Could not reach the portal" } as never); };
  const req = async (method: string, path: string, body?: { ops: Op[] }) => {
    const u = new URL(path, "http://x"), key = `${u.searchParams.get("app_id")}/${u.pathname.split("/")[6]}`;
    if (!u.pathname.startsWith("/api/v1/collab/")) return {};
    await Promise.resolve();
    portal.calls.push(`${method} ${key}`);
    fail(`${method} ${key}`);
    if (method === "POST" && portal.viewer) throw new m.HostError(403, { code: "forbidden", message: "Read-only", detail: { role: "viewer" } } as never);
    portal.before?.(`${method} ${key}`);
    const room = portal.rooms.get(key) ?? { head: 0, entries: new Map(), arrangement: {} as Record<string, unknown> };
    portal.rooms.set(key, room);
    if (method === "GET") return json({ head: room.head, entries: Object.fromEntries([...room.entries].map(([id, e]) => [id, { ...e, at: 1 }])), arrangement: room.arrangement });
    const applied: object[] = [], rejected: object[] = [];
    if ((body?.ops.length ?? 0) > 50) throw new Error("too many ops");
    (body?.ops ?? []).forEach((op, i) => {
      if (op.op === "arr") { room.arrangement[op.key ?? ""] = json(op.value); applied.push({ i, seq: ++room.head }); return; }
      const now = room.entries.get(op.id ?? "");
      if (op.ifSeq !== undefined && (now?.seq ?? 0) !== op.ifSeq) { rejected.push({ i, code: "conflict", current: now }); return; }
      if (op.op === "del") room.entries.delete(op.id ?? ""); else room.entries.set(op.id ?? "", { value: json(op.value), seq: room.head + 1, by: "u_me" });
      applied.push({ i, seq: ++room.head });
    });
    return { applied, rejected };
  };
  const api = async (_account: string, method: string, path: string, body?: { title: string; due?: string }) => {
    await Promise.resolve();
    portal.calls.push(`${method} ${path}`);
    fail(`${method} ${path}`);
    if (method === "GET" && path === "workspaces/ws/board") return json({ tasks: portal.tasks });
    if (method === "POST" && path === "workspaces/ws/tasks") { const t = { id: `task_${++portal.n}`, updatedAt: 100 + portal.n, commentCount: 0, ...must(body) }; portal.tasks.push(t); return json({ task: t }); }
    if (method === "DELETE") { portal.tasks = portal.tasks.filter((t) => `tasks/${t.id}` !== path); return { ok: true }; }
    return {};
  };
  return { ...m, req, api: { ...m.api, portal: api } };
});
import { HostError } from "../api/client";

const room = (key: string) => [...(portal.rooms.get(key)?.entries ?? new Map<string, Entry>())];
const put = (key: string, id: string, value: unknown, by = "u_priya") => { const r = portal.rooms.get(key) ?? { head: 0, entries: new Map(), arrangement: {} as Record<string, unknown> }; portal.rooms.set(key, r); r.entries.set(id, { value, seq: ++r.head, by }); };
const total = () => room(`${NOTES}/notes`).length + room(`${SCHEDULE}/schedule`).length + room(`${CANVAS}/canvas`).length + room(`${BOARD}/board.work`).length + room("core/shelf").length + room("core/starters").length + portal.tasks.length;

let root: HTMLElement;
const flush = (ms = 0) => act(async () => { await new Promise((r) => setTimeout(r, ms)); for (let i = 0; i < 20; i++) await Promise.resolve(); });
const settled = async (ok: () => boolean) => { for (let i = 0; i < 60 && !ok(); i++) await flush(10); expect(ok()).toBe(true); };
const tree = (role: string) => ({ active: { account: "acc", org: "org", workspace: "acc/ws" }, local: [{ id: "local:me", name: "Mine" }], accounts: [{ id: "acc", status: "online", user: { id: "u_me", name: "Sara" }, orgs: [{ id: "org", name: "Org", role, workspaces: [{ id: "acc/ws", name: "Design", role, projects: [] }] }] }] }) as never;
const show = async (role = "member") => {
  contexts.value = tree(role);
  await act(async () => { render(h("div", {}, h(StarterCard, {}), h(StarterDialog, {})), root); });
  await flush(5);
};
const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
const click = async (el: HTMLElement | undefined) => { await act(async () => { must(el).click(); }); await flush(5); };
const dialog = () => document.querySelector<HTMLElement>(".starter");
const input = (label: string) => { const l = must([...document.querySelectorAll("label.lbl")].find((x) => x.textContent === label)); return must(document.getElementById(must(l.getAttribute("for")))) as HTMLInputElement; };
const type = (el: HTMLInputElement, v: string) => act(() => { el.value = v; el.dispatchEvent(new InputEvent("input", { bubbles: true })); });
const box = (label: string) => must([...must(dialog()).querySelectorAll<HTMLLabelElement>(".mini-check")].find((l) => l.textContent?.startsWith(label))?.querySelector("input"));
const radio = (label: string) => must([...must(dialog()).querySelectorAll<HTMLLabelElement>(".mini-radio")].find((l) => l.textContent?.startsWith(label))?.querySelector("input"));
const open = async () => { await act(async () => { runCommand("startWithSet"); }); await flush(5); };
const add = async () => { await click([...must(dialog()).querySelectorAll<HTMLButtonElement>(".df button")].at(-1)); await settled(() => !dialog() || !!dialog()?.querySelector(".mini-error, [role=alert]")); };
const said = () => toasts.value.map((t) => t.text);
const press = async (action: string) => { await act(async () => { must(toasts.value.find((t) => t.action === action)?.onAction)(); }); };

beforeEach(() => {
  Object.assign(portal, { rooms: new Map(), tasks: [], calls: [], n: 0, down: "", viewer: false, before: null });
  localStorage.clear(); resetStartersForTests(); toasts.value = [];
  root = document.createElement("div"); document.body.appendChild(root);
  status.value = { ...(status.value ?? {}), health: "ok" } as never;
  layout.value = { mode: 1, items: [] } as never;
  apps.value = [[BOARD, "Board"], [NOTES, "Notes"], [SCHEDULE, "Schedule"], [CANVAS, "Canvas"]].map(([id, name]) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane"] }] } })) as never;
});
afterEach(async () => {
  await act(async () => { closeStarters(); render(null, root); });
  root.remove();
  await act(async () => { resetShelfForTests(); resetStartersForTests(); contexts.value = null; });
});

describe("the offer on Home", () => {
  it("is there while nobody has made anything, and opens the dialog", async () => {
    await show();
    expect(root.querySelector("h2")?.textContent).toBe("Nothing is in Design yet");
    await click(button("Choose a set…"));
    expect(dialog()?.getAttribute("role")).toBe("dialog");
    expect(portal.calls.every((c) => c.startsWith("GET"))).toBe(true);
  });

  it.each([
    ["a task", () => portal.tasks.push({ id: "t", title: "T", updatedAt: 1, commentCount: 0 })],
    ["a note", () => put(`${NOTES}/notes`, "n_1", {})],
    ["a shelf", () => put("core/shelf", "x", {})],
    ["a set somebody used", () => put("core/starters", "place", { v: 1, name: "A launch" })],
  ])("is not there with %s, and does not ask again", async (_what, make) => {
    make();
    await show();
    expect(starterOffer.value).toBeNull();
    portal.calls = [];
    await act(async () => { resetStartersForTests(); render(null, root); });
    await show();
    expect(portal.calls).toEqual([]);
  });

  it("goes for good with Not now, and when a teammate starts the place", async () => {
    await show();
    await click(button("Not now"));
    expect(root.querySelector(".starter-offer")).toBeNull();
    localStorage.clear(); resetStartersForTests();
    await act(async () => { render(null, root); }); await show();
    expect(root.querySelector(".starter-offer")).not.toBeNull();
    await act(async () => { for (const t of [...eventTaps]) t({ type: "portal.collab.ops", at: 1, account: "acc", orgId: "org", scope: { kind: "workspace", workspaceId: "ws" }, target: { kind: "room", id: "core/starters" }, data: {} } as never); });
    expect(root.querySelector(".starter-offer")).toBeNull();
  });

  it("is not made to someone who may only look, nor the command", async () => {
    await show("viewer");
    expect(portal.calls).toEqual([]);
    expect(paletteCommands().find((c) => c.name === "startWithSet")?.available?.()).toBe(false);
    await open();
    expect(starterSheet.value).toBeNull();
  });

  it("asks again later when the team cannot be reached", async () => {
    portal.down = "board";
    await show();
    expect(starterOffer.value).toBeNull();
    portal.down = "";
    await act(async () => { render(null, root); }); await show();
    expect(starterOffer.value).not.toBeNull();
  });
});

describe("the dialog", () => {
  it("shows every item by app before anything is made, and follows the set, the name and the day", async () => {
    await show(); await open();
    const legends = () => [...must(dialog()).querySelectorAll(".starter-plan legend")].map((l) => l.textContent);
    expect(legends()).toEqual(["Board", "Notes", "Schedule", "Canvas", "First steps for everyone new"]);
    expect(dialog()?.textContent).toContain("Launch Design");
    type(input("What are you launching?"), "Atlas");
    expect(dialog()?.textContent).toContain("Atlas launch brief");
    type(input("Launch day"), "2027-13-01");
    expect(must(button("Add items") ?? [...must(dialog()).querySelectorAll<HTMLButtonElement>(".df button")].at(-1)).disabled).toBe(true);
    expect(dialog()?.textContent).toContain("Choose a day.");
    await click(radio("A weekly team"));
    expect(dialog()?.textContent).toContain("Atlas: how we work");
    expect(input("First weekly meeting").value).toMatch(/^\d{4}-\d\d-\d\d$/);
    expect(portal.calls.filter((c) => !c.startsWith("GET"))).toEqual([]);
  });

  it("does not take a day that has passed", async () => {
    await show(); await open();
    type(input("Launch day"), "2020-01-06");
    expect(dialog()?.textContent).toContain("Choose today or a later day.");
    expect(must([...must(dialog()).querySelectorAll<HTMLButtonElement>(".df button")].at(-1)).disabled).toBe(true);
  });

  it("leaves out the items of an app that is off, and says so", async () => {
    apps.value = apps.value.map((a) => (a.id === CANVAS ? { ...a, enabled: false } : a));
    await show(); await open();
    expect(dialog()?.textContent).toContain("Canvas is not turned on here, so its items are left out.");
    await add();
    expect(room(`${CANVAS}/canvas`)).toEqual([]);
    expect(portal.tasks.length).toBe(8);
  });

  it("says who started the place before", async () => {
    put("core/starters", "place", { v: 1, set: "launch", name: "A launch", byName: "Priya", at: Date.now() - 3 * 864e5 });
    await show(); await open();
    expect(dialog()?.querySelector(".starter-was")?.textContent).toMatch(/^Priya started this workspace with “A launch” /);
  });
});

describe("adding a set", () => {
  it("fills the four apps, links the tasks, keeps the first note for the team and says what it did", async () => {
    await show(); await open();
    type(input("What are you launching?"), "Atlas");
    await click(box("Atlas launch day"));
    await add();
    expect(dialog()).toBeNull();
    expect(portal.tasks.map((t) => t.title)).toContain("Launch Atlas");
    expect(portal.tasks.every((t) => /^\d{4}-\d\d-\d\d$/.test(t.due ?? ""))).toBe(true);
    const notes = room(`${NOTES}/notes`);
    expect(notes).toHaveLength(1);
    expect(room(`${SCHEDULE}/schedule`)).toHaveLength(3);
    expect(room(`${CANVAS}/canvas`)).toHaveLength(7);
    expect(room(`${BOARD}/board.work`)).toHaveLength(9);
    expect(room("core/shelf").map(([id]) => id)).toEqual([discussionEntryId(NOTES, notes[0][0])]);
    expect(room("core/starters")[0][1].value).toMatchObject({ set: "launch", name: "A launch", byName: "Sara" });
    expect(said()).toEqual(["14 items added to Design"]);
    expect(starterOffer.value).toBeNull();
  });

  it("takes all of it out again from the notice", async () => {
    await show(); await open(); await add();
    expect(total()).toBeGreaterThan(20);
    await press("Undo");
    await settled(() => said().length > 1);
    expect(total()).toBe(0);
    expect(said().at(-1)).toBe("15 items taken out");
    expect(lastMade.value).toBeNull();
  });

  it("takes it out from the command bar, and leaves what somebody has worked on", async () => {
    await show(); await open(); await add();
    must(portal.tasks.find((t) => t.title === "Write the announcement")).updatedAt++;
    must(portal.tasks.find((t) => t.title === "Launch Design")).commentCount = 1;
    const [shape] = room(`${CANVAS}/canvas`).filter(([, e]) => (e.value as { kind: string }).kind === "sticky");
    put(`${CANVAS}/canvas`, shape[0], { ...(shape[1].value as object), text: "Mine" });
    expect(paletteCommands().find((c) => c.name === "starter.takeOut")?.available?.()).toBe(true);
    await act(async () => { expect(runCommand("starter.takeOut")).toBe(true); });
    await settled(() => said().length > 1);
    expect(portal.tasks.map((t) => t.title).sort()).toEqual(["Launch Design", "Write the announcement"]);
    expect(room(`${CANVAS}/canvas`)).toHaveLength(7);
    expect(room(`${NOTES}/notes`)).toEqual([]);
    expect(room("core/shelf")).toEqual([]);
    expect(room(`${BOARD}/board.work`)).toEqual([]);
    expect(said().at(-1)).toBe("12 items taken out. Write the announcement, Launch Design and Design launch stay, because someone has worked on them.");
    expect(paletteCommands().find((c) => c.name === "starter.takeOut")).toBeUndefined();
  });

  it("does not fill a place a teammate is filling right now", async () => {
    await show(); await open();
    portal.before = (what) => { if (what === "POST core/starters") { portal.before = null; put("core/starters", "place", { v: 1, set: "weekly", name: "A weekly team", byName: "Priya", at: Date.now() }); } };
    await add();
    expect(dialog()?.textContent).toContain("Priya started this workspace a moment ago. Look at what is there first.");
    expect(portal.tasks).toEqual([]);
    expect(room(`${NOTES}/notes`)).toEqual([]);
    expect(room("core/starters")).toHaveLength(1);
  });

  it("takes out what was made when a part does not go through", async () => {
    await show(); await open();
    portal.down = /POST dev\.mini\.schedule/;
    await add();
    expect(dialog()?.textContent).toContain("Mini lost the connection to your team. Nothing was added.");
    expect(total()).toBe(0);
    portal.down = "";
    expect(must([...must(dialog()).querySelectorAll<HTMLButtonElement>(".df button")].at(-1)).disabled).toBe(false);
    await add();
    expect(dialog()).toBeNull();
    expect(portal.tasks).toHaveLength(8);
  });

  it("keeps the way back when the connection goes and what was made cannot be taken out yet", async () => {
    await show(); await open();
    portal.before = (what) => { if (what.startsWith(`POST ${SCHEDULE}`)) { portal.down = /./; throw new HostError(502, { code: "upstream_error", message: "gone" } as never); } };
    await add();
    expect(dialog()?.textContent).toContain("Some items were added and could not be taken out again.");
    portal.down = ""; portal.before = null;
    expect(room(`${NOTES}/notes`)).toHaveLength(2);
    await act(async () => { expect(runCommand("starter.takeOut")).toBe(true); });
    await settled(() => said().length > 0);
    expect(total()).toBe(0);
  });

  it("says why when the Portal does not let the person add", async () => {
    await show(); await open();
    portal.viewer = true;
    await add();
    expect(dialog()?.textContent).toContain("You can look at this place but not add to it.");
    expect(total()).toBe(0);
  });
});
