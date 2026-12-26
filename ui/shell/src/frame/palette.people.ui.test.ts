// @vitest-environment happy-dom
// People through the palette as a person uses it: a teammate's name is a row with what you have together beside it, and the words
// "tasks for", "message", "call" and "task for … : …" do what they say. Only read-only actions are called before a press.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, contexts, eventTaps, layout, paletteOpen, toasts } from "../state/store";
import { protection } from "../state/lock";
import { usageInfo } from "../state/usage";
import { dispatchPalettePayload, paletteSession } from "../state/desktopBridge";
import { __resetPeopleHereForTests, wirePeopleHere } from "../state/peopleHere";
import { Palette } from "./Palette";
import { must } from "../testSupport";

const A = (id: string, appId: string, appName: string, sideEffect = "none") => ({ id, appId, appName, title: id, sideEffect, input: { type: "object", properties: {} } });
const BOARD = "dev.mini.teamboard", SCHEDULE = "dev.mini.schedule", PORTAL = "dev.mini.portal", KEPT = "dev.mini.keepintouch", CONTACTS = "dev.mini.people";
const ACTIONS = [
  A("teamboard.project.people.v1", BOARD, "Board"), A("teamboard.tasks.list.v1", BOARD, "Board"), A("teamboard.task.create.v1", BOARD, "Board", "external"),
  A("schedule.events.list.v1", SCHEDULE, "Schedule"), A("schedule.event.create.v1", SCHEDULE, "Schedule", "local"),
  A("keepintouch.people.search.v1", KEPT, "Keep in touch"), A("keepintouch.person.get.v1", KEPT, "Keep in touch"),
  A("people.launcher.names.v1", CONTACTS, "People"), A("people.launcher.reach.v1", CONTACTS, "People"), A("keepintouch.launcher.find.v1", KEPT, "Keep in touch"),
];
let listed = ACTIONS;
const calls: { action: string; input: Record<string, unknown> }[] = [];
const portal: string[] = [];
let answers: Record<string, (input: Record<string, unknown>) => unknown> = {};
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => listed, coreSettings: async () => ({}), saveCoreSettings: async () => ({}), usage: async () => ({ enabled: true, apps: [] }), usageRecord: async () => ({}), iconUrl: () => "",
    portal: async (_a: string, method: string, path: string) => { portal.push(`${method} ${path}`); return path.includes("conversations") ? { conversations: [{ id: "dm1", kind: "dm", members: ["user:me", "user:sam"], lastAt: Date.now() - 60_000, mine: [{ address: "user:me", unread: 1 }], last: { from: "user:sam", body: "Budget looks fine" } }] } : {}; },
    invoke: async (r: { action: string; input: Record<string, unknown> }) => { calls.push(r); return { status: "ok", invocation: "i", output: (await answers[r.action]?.(r.input)) ?? {} }; } } };
});
vi.mock("../state/desktopBridge", async (orig) => ({ ...(await orig<typeof import("../state/desktopBridge")>()), dispatchPalettePayload: vi.fn(), closeFloatingPalette: vi.fn() }));
vi.mock("../state/coreRooms", async (orig) => ({ ...(await orig<typeof import("../state/coreRooms")>()), beatCoreRoom: async () => undefined }));

const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane"] }] } });
const TEAM = { account: "acc", org: "org", workspace: "acc/ws" };
const tree = (active: object) => ({ active, local: [{ id: "local", name: "Mine" }], accounts: [{ id: "acc", portalUrl: "", user: { id: "me", name: "Vee", email: "vee@acme.test" }, status: "ok", orgs: [{ id: "org", name: "Acme", role: "member", workspaces: [{ id: "acc/ws", name: "Team", role: "member", projects: [] }] }] }] }) as never;

let root: HTMLElement;
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const field = () => must(root.querySelector<HTMLInputElement>('[role="combobox"]'));
const title = (el: Element | null | undefined) => el?.querySelector(".a")?.textContent ?? "";
const group = (k: string) => [...root.querySelectorAll<HTMLElement>(`[data-group="${k}"] [role="option"]`)].map(title);
const people = () => group("launcher:people");
const selected = () => title(root.querySelector('[role="option"][aria-selected="true"]'));
const detail = () => root.querySelector(".pal-person")?.textContent ?? "";
const key = async (k: string, o: KeyboardEventInit = {}) => { await act(async () => { must(document.activeElement).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); }); await flush(); };
const type = async (v: string) => { const el = field(); el.value = v; await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); for (let i = 0; i < 5; i++) await flush(130); };
const open = async (typed: string, props: { standalone?: boolean } = {}) => { act(() => render(h(Palette, props), root)); await flush(); await type(typed); };
const changed = () => calls.filter((c) => !must(ACTIONS.find((a) => a.id === c.action)).sideEffect.startsWith("none"));
const at = (hours: number) => { const d = new Date(Date.now() + hours * 3_600_000), p = (n: number) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  listed = ACTIONS; calls.length = 0; portal.length = 0; toasts.value = []; usageInfo.value = null; layout.value = { mode: 1, items: [] };
  answers = {
    "teamboard.project.people.v1": () => ({ people: [{ id: "me", name: "Vee" }, { id: "sam", name: "Sam Lee", email: "sam@acme.test" }, { id: "bea", name: "Bea Cole" }] }),
    "teamboard.tasks.list.v1": (i) => ({ board: { columns: [{ id: "a", name: "To do" }, { id: "z", name: "Done" }] }, tasks: i.assignee === "user:sam" ? [{ id: "T1", title: "Send budget", column: "To do", columnId: "a", assignee: "Sam Lee", due: null }, { id: "T2", title: "Old one", column: "Done", columnId: "z", assignee: "Sam Lee" }] : [] }),
    "schedule.events.list.v1": (i) => (i.person ? { own: true, events: i.person === "sam" ? [{ id: "e1", title: "Launch review", start: at(3), end: at(4), day: at(3).slice(0, 10), yours: true, people: ["Sam Lee"] }, { id: "e2", title: "Dentist", start: at(5), end: at(6), yours: false }] : [] } : { events: [] }),
    "keepintouch.people.search.v1": () => ({ people: [{ id: "k1", name: "Sam Ortiz", lastText: "last talked 5 weeks ago" }, { id: "k2", name: "Mina", found: "Sam's sister" }] }),
    "keepintouch.person.get.v1": (i) => ({ person: { id: "k1", name: "Sam Ortiz", has: ["phone"], notes: [{ id: "n", text: "Allergic to nuts" }], ...(i.contact ? { contact: { phone: "+1 555 0100" } } : {}) } }),
  };
  contexts.value = tree(TEAM);
  apps.value = [app(BOARD, "Board"), app(SCHEDULE, "Schedule"), app(PORTAL, "Portal"), app(KEPT, "Keep in touch")] as never;
  paletteSession.value = { shown: true, locked: false, seq: 1 }; paletteOpen.value = true;
  root = document.createElement("div"); document.body.appendChild(root);
  wirePeopleHere();
});
afterEach(() => { act(() => render(null, root)); root.remove(); __resetPeopleHereForTests(); paletteOpen.value = false; apps.value = []; contexts.value = null; layout.value = { mode: 1, items: [] }; vi.clearAllMocks(); vi.unstubAllGlobals(); });

describe("a name", () => {
  it("is a row with who it is, and what you have together beside it", async () => {
    await open("sam");
    expect(people()).toEqual(["Sam Lee", "Sam Ortiz"]);
    expect(selected()).toBe("Sam Lee");
    expect(root.querySelector('[data-group="launcher:people"]')?.textContent).toContain("SL");
    for (const s of ["sam@acme.test", "Send budget", "Launch review", "Sam: Budget looks fine", "1 unread"]) expect(detail()).toContain(s);
    for (const s of ["Old one", "Dentist"]) expect(detail()).not.toContain(s);
    expect(changed()).toEqual([]);
    expect(portal.every((p) => p.startsWith("GET "))).toBe(true);
  });
  it("opens the messages you have, on Return", async () => {
    await open("sam lee"); await key("Enter");
    expect(layout.value.items.map((i) => [i.appId, i.params])).toEqual([[PORTAL, { section: "messages", conversation: "dm1" }]]);
  });
  it("starts a message to someone you have none with", async () => {
    await open("message bea"); expect(selected()).toBe("Message Bea Cole"); await key("Enter");
    expect(layout.value.items[0]?.params).toEqual({ section: "messages", to: "Bea Cole" });
  });
  it("offers a guest of the organisation no message to anyone", async () => {
    contexts.value = JSON.parse(JSON.stringify(tree(TEAM)).replace('"role":"member"', '"role":"guest"'));
    await open("sam lee");
    expect(people().join()).toContain("Sam Lee");
    await key("k", { ctrlKey: true });
    expect(root.textContent).not.toContain("Message Sam");
  });
  it("says who is here now, and lists no second row to go to them", async () => {
    await act(async () => { for (const t of [...eventTaps]) t({ type: "portal.collab.presence", account: "acc", orgId: "org", mine: false, scope: { kind: "workspace", workspaceId: "acc/ws", projectId: null }, target: { kind: "collab", id: "core/people" }, data: { session: "s", peer: { id: "sam", name: "Sam Lee", live: { v: 1, app: BOARD, view: "main", key: "k", title: "Sprint plan", since: Date.now() } } } } as never); });
    await open("sam lee");
    expect(root.querySelector('[data-group="launcher:people"]')?.textContent).toContain("Here now, Sprint plan in Board");
    expect(root.textContent).not.toContain("Go to Sam Lee");
    await key("k", { ctrlKey: true });
    const menu = [...root.querySelectorAll(".lp-act .t")].map((e) => e.textContent);
    expect(menu).toEqual(["Message Sam", "See their tasks", "Give Sam a task", "Plan a call with them", "Go to Sprint plan", "Follow Sam", "Copy their email"]);
  });
  it("is one row for a teammate who is in Keep in touch under the same name and address", async () => {
    answers["keepintouch.people.search.v1"] = (i) => ({ people: [{ id: "k9", name: "Sam Lee", lastText: "last talked today", ...((i.emails as string[] | undefined)?.includes("sam@acme.test") ? { is: "sam@acme.test" } : {}) }] });
    await open("sam lee"); await flush(200);
    expect(people()).toEqual(["Sam Lee"]);
    await key("k", { ctrlKey: true });
    const menu = [...root.querySelectorAll(".lp-act .t")].map((e) => e.textContent);
    expect(menu).toEqual(expect.arrayContaining(["Message Sam", "Open in Keep in touch", "Copy their phone number", "Copy their email"]));
    expect(menu.filter((m) => m === "Copy their email")).toHaveLength(1);
    expect(calls.filter((c) => c.input.contact)).toEqual([]);
  });
  it("shows nothing of Keep in touch but the name and a number to copy, read again on the press", async () => {
    const write = vi.fn(async () => {}); vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: write }, userAgent: navigator.userAgent, platform: navigator.platform });
    await open("call sam ortiz");
    expect(selected()).toBe("Copy Sam Ortiz’s phone number");
    expect(root.textContent).not.toContain("Allergic");
    expect(calls.filter((c) => c.input.contact)).toEqual([]);
    await key("Enter");
    expect(write).toHaveBeenCalledWith("+1 555 0100");
  });
});

describe("the person's own contacts", () => {
  const menu = () => [...root.querySelectorAll(".lp-act .t")].map((e) => e.textContent);
  beforeEach(() => {
    apps.value = [...apps.value, app(CONTACTS, "People")] as never;
    answers["people.launcher.names.v1"] = () => ({ people: [{ id: "c1", name: "Sammy L", has: ["phone", "email"], is: "sam@acme.test" }, { id: "c2", name: "Sam Ortiz", has: ["email"] }, { id: "c3", name: "Sam Tailor", has: ["phone", "email"], about: "Cheats at cards" }] });
    answers["people.launcher.reach.v1"] = (i) => ({ value: i.what === "phone" ? "+1 555 0199" : "tailor@shop.example" });
  });
  it("are in the same group, once each: with a teammate by address and with Keep in touch by name", async () => {
    await open("sam");
    expect(people()).toEqual(["Sam Lee", "Sam Ortiz", "Sam Tailor"]);
    expect(root.textContent).not.toMatch(/Sammy L|Cheats|555 0199|tailor@/);
    // People is told only the address of the teammate the words name, and no detail is read before a press.
    expect(calls.filter((c) => c.action === "people.launcher.names.v1").at(-1)?.input).toEqual({ query: "sam", emails: ["sam@acme.test"] });
    expect(calls.some((c) => c.action === "people.launcher.reach.v1")).toBe(false);
    await key("k", { ctrlKey: true });
    expect(menu()).toEqual(expect.arrayContaining(["Message Sam", "Open their contact card", "Copy their phone number", "Copy their email", "Email Sam"]));
  });
  it("open their card on Return, and their number is read and copied on the press", async () => {
    const write = vi.fn(async () => {}); vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: write }, userAgent: navigator.userAgent, platform: navigator.platform });
    await open("call sam tailor");
    expect(selected()).toBe("Copy Sam Tailor’s phone number");
    await key("Enter");
    expect(calls.at(-1)).toMatchObject({ action: "people.launcher.reach.v1", input: { id: "c3", what: "phone" } });
    expect(write).toHaveBeenCalledWith("+1 555 0199");
    act(() => render(null, root)); paletteOpen.value = true;
    await open("sam tailor"); await key("Enter");
    expect(layout.value.items.map((i) => [i.appId, i.params])).toEqual([[CONTACTS, { person: "c3" }]]);
  });
  it("are found in a personal workspace too, where there is nobody else", async () => {
    contexts.value = tree({ workspace: "local" });
    await open("tailor");
    expect(people()).toEqual(["Sam Tailor"]);
  });
  it("are not listed again among the things of the app they are kept in", async () => {
    apps.value = apps.value.map((a) => (a.id === KEPT ? { ...a, firstParty: true, manifest: { ...a.manifest, actions: [{ id: "keepintouch.launcher.find.v1", sideEffect: "none" }], launcher: { search: { action: "keepintouch.launcher.find.v1" } } } } : a)) as never;
    const item = (id: string, title: string) => ({ id, title, actions: [{ do: "open", title: "Open", view: "main", params: { person: id } }] });
    answers["keepintouch.launcher.find.v1"] = () => ({ screen: "list", items: [item("k1", "Sam Ortiz"), item("k9", "Sam’s dentist")] });
    await open("sam");
    expect(people()).toContain("Sam Ortiz");
    expect(group(`thing:${KEPT}:named`)).toEqual(["Sam’s dentist"]);
  });
});

describe("words that ask for something", () => {
  it("tasks for sam: their open tasks are the first rows", async () => {
    await open("tasks for sam");
    expect(group("launcher:people-tasks")).toEqual(["Send budget"]);
    expect(selected()).toBe("Send budget");
    await key("Enter"); await flush();
    expect(layout.value.items[0]?.params).toMatchObject({ task: "T1" });
  });
  it("says so when they have none", async () => {
    await open("bea's tasks");
    expect(group("launcher:people-tasks")).toEqual([]);
    expect(root.querySelector('[data-group="launcher:people"]')?.textContent).toContain("No open tasks on this board");
  });
  it("call sam joins the call you are both in, and offers a message when there is none", async () => {
    await open("call sam lee"); expect(selected()).toBe("Message Sam Lee");
    expect([...root.querySelectorAll(".pal-person button")].map((b) => b.textContent)).toEqual(["Message Sam", "Plan a call with them", "See their tasks"]);
    act(() => render(null, root)); paletteOpen.value = true;
    answers["schedule.events.list.v1"] = (i) => (i.person ? { own: true, events: [{ id: "e1", title: "Standup", start: at(-0.1), end: at(1), yours: true, link: "https://meet.example/x" }] } : { events: [] });
    await open("call sam lee"); expect(selected()).toBe("Join your call with Sam Lee");
  });
  it("task for Sam: … is given to them, once the person has said yes", async () => {
    answers["teamboard.task.create.v1"] = () => ({ task: { id: "T9" } });
    await open("task for Sam: send budget");
    expect(selected()).toBe("Task for Sam Lee: Send budget");
    await key("Enter"); expect(changed()).toEqual([]);
    await act(async () => { must([...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.startsWith("Add the task"))).click(); });
    expect(changed().map((c) => c.input)).toEqual([{ title: "Send budget", assignee: "user:sam" }]);
  });
});

describe("where it stays quiet", () => {
  it("a personal workspace with nobody else asks nobody and shows nothing", async () => {
    contexts.value = tree({ workspace: "local" }); listed = ACTIONS.filter((a) => a.appId !== KEPT && a.appId !== CONTACTS);
    await open("sam");
    expect(people()).toEqual([]);
    expect(calls.some((c) => c.action === "teamboard.project.people.v1")).toBe(false);
    expect(portal).toEqual([]);
  });
  it("nothing is asked or shown while Mini is locked", async () => {
    paletteSession.value = { shown: true, locked: true, seq: 1 };
    await open("sam", { standalone: true });
    expect(people()).toEqual([]);
    expect(calls).toEqual([]);
  });
  it("forgets the names from Keep in touch and People when Mini locks, and when the workspace changes", async () => {
    apps.value = [...apps.value, app(CONTACTS, "People")] as never;
    answers["people.launcher.names.v1"] = () => ({ people: [{ id: "c3", name: "Sam Tailor", has: ["phone"] }] });
    const silent = () => { answers["keepintouch.people.search.v1"] = answers["people.launcher.names.v1"] = () => new Promise(() => {}); };
    const names = { ...answers };
    await open("sam", { standalone: true });
    expect(people()).toEqual(expect.arrayContaining(["Sam Ortiz", "Sam Tailor"]));
    // Asked again and not answered yet: nothing read before may stand in for the answer.
    silent();
    await act(async () => { paletteSession.value = { ...paletteSession.value, locked: true }; }); await flush();
    expect(people()).toEqual([]);
    await act(async () => { paletteSession.value = { ...paletteSession.value, locked: false }; }); await flush();
    if (field().value !== "sam") await type("sam");
    expect(people()).not.toEqual(expect.arrayContaining(["Sam Ortiz"])); expect(people()).not.toEqual(expect.arrayContaining(["Sam Tailor"]));
    act(() => render(null, root)); answers = { ...names };
    await open("sam"); expect(people()).toEqual(expect.arrayContaining(["Sam Ortiz", "Sam Tailor"]));
    silent();
    await act(async () => { contexts.value = tree({ workspace: "local" }); }); await flush();
    expect(people()).toEqual([]);
  });
  it("shows nobody in the window while Mini is locked", async () => {
    const was = protection.value;
    await open("sam"); expect(people()).toContain("Sam Ortiz");
    await act(async () => { protection.value = { state: "locked" } as never; }); await flush();
    expect(people()).toEqual([]);
    protection.value = was;
  });
  it("the floating launcher sends the pick to the main window and never says who is away", async () => {
    await open("sam lee", { standalone: true });
    expect(root.querySelector('[data-group="launcher:people"]')?.textContent).toContain("In this workspace");
    await key("Enter");
    expect(dispatchPalettePayload).toHaveBeenCalledWith({ kind: "view", appId: PORTAL, params: { section: "messages", conversation: "dm1" } });
  });
});

it("a person who is found late does not come under Return in place of the row that was there", async () => {
  let answer = () => {}; const slow = new Promise<void>((ok) => { answer = ok; });
  listed = [...ACTIONS, A("notes.beacon.v1", "dev.mini.notes", "Notes")].map((a) => (a.id === "notes.beacon.v1" ? { ...a, title: "Message beacon" } : a));
  answers["teamboard.project.people.v1"] = () => slow.then(() => ({ people: [{ id: "bea", name: "Bea Cole" }] }));
  await open("message bea"); await flush(400);
  expect(selected()).toBe("Message beacon");
  answer(); await flush(50);
  expect(people()).toEqual(["Message Bea Cole"]);
  expect(selected()).toBe("Message beacon");
});
