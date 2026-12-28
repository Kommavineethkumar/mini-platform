// @vitest-environment happy-dom
// Request forms of an app made in Builder, in the shell against a small stand-in for the Portal: making one, somebody without the app
// filling it in, what they are told afterwards, and what is refused. The rooms are kept per app, with who wrote each entry.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { MadeField } from "@mini/sdk/madeRecords";
import { openLink } from "../state/openUrl";
import { followed, forgetTold, look } from "../state/madeFormsTold";
import { closeForms, formsSheet, openForms, wireForms } from "../state/madeFormsOpen";
import type { SharedTable } from "../state/madeRecords";
import { readAnew } from "../state/sameRead";
import { apps, contexts, eventTaps, status, toasts } from "../state/store";
import { MadeFormsDialog } from "./MadeFormsDialog";
import { STARTER_COMMANDS } from "./starterCommands";
import { linkRow } from "./palette/linkRow";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not there"); return v; };
type Entry = { value: unknown; seq: number; by: string; at: number };
type Op = { op: string; id: string; value?: unknown; ifSeq?: number };
const APP = "local.desk", KEY = "desk1";
const portal = vi.hoisted(() => ({ rooms: {} as Record<string, Record<string, Entry>>, seq: 0, me: "u_asha", down: false, lost: false, closed: [] as string[], barred: [] as string[], asked: [] as string[], tables: [] as unknown[], can: null as string | null }));
vi.mock("../state/madeRecords", async (orig) => ({ ...(await orig<typeof import("../state/madeRecords")>()), sharedTables: async () => portal.tables }));
vi.mock("../state/boardForms", () => ({ boardForms: async () => [], openBoardForm: () => true }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const req = async (method: string, path: string, body?: { ops: Op[] }) => {
    await Promise.resolve();
    portal.asked.push(path);
    if (portal.down) throw new m.HostError(502, { code: "upstream_error", message: "down" } as never);
    const url = new URL(path, "http://x"), name = `${url.searchParams.get("app_id")}/${url.pathname.replace(/\/ops$/, "").split("/").at(-1)}`, room = (portal.rooms[name] ??= {});
    if (portal.closed.some((c) => name.startsWith(c))) throw new m.HostError(403, { code: "forbidden", message: "no" } as never);
    if (method === "GET") return { head: portal.seq, entries: structuredClone(room), ...(portal.can ? { made: { can: portal.can } } : {}) };
    const applied: object[] = [], rejected: object[] = [];
    (body?.ops ?? []).forEach((op, i) => {
      if (portal.barred.includes(name) || portal.barred.includes(`${name} ${op.id}`)) { rejected.push({ i, code: "not_yours" }); return; }
      if (op.ifSeq !== undefined && op.ifSeq !== (room[op.id]?.seq ?? 0)) { rejected.push({ i, code: "conflict" }); return; }
      if (op.op === "set") room[op.id] = { value: op.value, seq: ++portal.seq, by: portal.me, at: Date.now() }; else { portal.seq++; delete room[op.id]; }
      applied.push({ i, seq: portal.seq });
    });
    if (portal.lost) { portal.lost = false; throw new m.HostError(502, { code: "upstream_error", message: "lost" } as never); }
    return { applied, rejected };
  };
  return { ...m, req, api: { ...m.api, iconUrl: () => "", portal: async () => ({}) } };
});

const f = (name: string, type: MadeField["type"], more: Partial<MadeField> = {}): MadeField => ({ name, words: name.replace(/([A-Z])/g, " $1").toLowerCase(), type, ...more });
const TABLE: SharedTable = {
  appId: APP, app: "Desk", team: KEY, table: "requests", one: "request", many: "requests", title: "request", list: "desk.requests.v1",
  fields: [f("askedBy", "text"), f("details", "long"), f("due", "date"), f("request", "text"), f("status", "choice", { options: ["New", "In progress", "Done"] }), f("takenBy", "text")],
};
const NAMES: Record<string, string> = { u_asha: "Asha", u_priya: "Priya", u_ben: "Ben" };
const room = (what: string) => portal.rooms[what.includes("/") ? what : `${APP}/${KEY}.${what}`] ?? {};
const put = (what: string, id: string, value: unknown, by: string) => { const name = what.includes("/") ? what : `${APP}/${KEY}.${what}`; (portal.rooms[name] ??= {})[id] = { value, seq: ++portal.seq, by, at: Date.now() }; };

let root: HTMLElement;
const flush = (ms = 6) => act(async () => { for (let n = 0; n < 4; n++) { await new Promise((r) => setTimeout(r, ms)); for (let i = 0; i < 40; i++) await Promise.resolve(); } });
const dialog = () => document.querySelector<HTMLElement>("[role=dialog], dialog");
const words = () => dialog()?.textContent ?? "";
const button = (name: string) => [...document.querySelectorAll("button, [role=menuitem]")].find((b) => b.textContent === name || b.getAttribute("aria-label") === name) as HTMLElement | undefined;
const row = (name: string) => [...must(dialog()).querySelectorAll<HTMLElement>(".mf-list button")].find((b) => b.textContent?.startsWith(name));
const click = async (el: HTMLElement | null | undefined) => { await act(async () => { must(el).focus(); must(el).click(); }); await flush(); };
const field = (label: string) => must([...must(dialog()).querySelectorAll("label")].find((l) => l.textContent?.startsWith(label))).htmlFor;
const type = async (label: string, v: string) => { const el = must(document.getElementById(field(label))) as HTMLInputElement; await act(async () => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
/** Sits down as somebody else: another person's Mini, with or without the app. */
const as = async (who: string, o: { app?: boolean; role?: string } = {}) => {
  await act(async () => { closeForms(); });
  portal.me = who; portal.tables = o.app ? [TABLE] : []; readAnew(); toasts.value = [];
  await act(async () => {
    apps.value = (o.app ? [{ id: APP, enabled: true, manifest: { id: APP, name: "Desk", views: [] } }] : []) as never;
    contexts.value = {
      active: { account: "acc", org: "org", workspace: "acc/ws" }, local: [],
      accounts: [{ id: "acc", status: "online", user: { id: who, name: NAMES[who] ?? who }, orgs: [{ id: "org", name: "Acme", role: "member", workspaces: [{ id: "acc/ws", name: "Studio", role: o.role ?? "member", projects: [] }] }] }],
    } as never;
  });
};
const open = async (how = {}) => { await act(async () => { openForms(how); }); await flush(); };
const PLACE = `acc ws ${APP}`;

wireForms();
beforeEach(async () => {
  root = document.createElement("div"); document.body.appendChild(root);
  Object.assign(portal, { rooms: {}, seq: 0, down: false, lost: false, closed: [], barred: [], asked: [], tables: [], can: null });
  localStorage.clear(); forgetTold(); status.value = "online" as never;
  put("sharing", "sharing", { on: true, at: 1, by: { id: "u_asha", name: "Asha" } }, "u_asha");
  await act(async () => { render(h(MadeFormsDialog, {}), root); });
});
afterEach(async () => { await act(async () => { closeForms(); render(null, root); }); root.remove(); });

const make = async () => { await as("u_asha", { app: true }); await open(); await click(button("Make a form")); await type("Name", "Ask for help"); await click(button("Save form")); };
const ask = async (what = "My screen flickers") => { await as("u_priya"); await open(); await click(row("Ask for help")); await type("What do you need?", what); await click(button("Send request")); };
const formId = () => must(Object.keys(room("forms")).find((id) => id.startsWith("form.")));
const record = () => must(Object.entries(room("t-requests"))[0]);

describe("making one", () => {
  it("is kept with the app's records, and Mini's own list names no app and no form", async () => {
    await make();
    const [[id, e]] = Object.entries(room("forms"));
    expect(id).toMatch(/^form\./);
    expect(e.value).toMatchObject({ v: 1, name: "Ask for help", by: { id: "u_asha", name: "Asha" }, into: { appId: APP, team: KEY, table: "requests" } });
    expect(room("core/forms")).toMatchObject({ [APP]: { value: { v: 1, app: APP, key: KEY } } });
    expect(JSON.stringify(room("core/forms"))).not.toMatch(/Desk|Ask for help/);
    expect(row("Ask for help")).toBeTruthy();
    expect(toasts.value.at(-1)?.text).toContain("also without the app");
  });
  it("says what is missing and saves nothing", async () => {
    await as("u_asha", { app: true }); await open(); await click(button("Make a form")); await click(button("Save form"));
    expect(words()).toContain("Give the form a name.");
    expect(room("forms")).toEqual({});
  });
  it("stops, starts and goes away with Undo, and never over a teammate's change", async () => {
    await make();
    await click(button("More for Ask for help")); await click(button("Stop taking requests"));
    expect(words()).toContain("Takes no requests for now");
    await act(async () => { must(toasts.value.at(-1)).onAction?.(); }); await flush();
    expect(words()).not.toContain("Takes no requests for now");
    await click(button("More for Ask for help")); await click(button("Remove for everyone"));
    expect(Object.keys(room("forms"))).toEqual(["table.requests"]);
    await act(async () => { must(toasts.value.at(-1)).onAction?.(); }); await flush();
    expect(Object.keys(room("forms"))).toHaveLength(2);
    await click(button("More for Ask for help")); await click(button("Change this form")); await type("Name", "Mine");
    const e = must(room("forms")[formId()]); put("forms", formId(), { ...(e.value as object), name: "Theirs", at: 9 }, "u_ben");
    await click(button("Save changes"));
    expect(words()).toContain("Somebody changed this form meanwhile");
    expect(room("forms")[formId()]?.value).toMatchObject({ name: "Theirs" });
  });
  it("goes away also where what its table keeps was left by somebody else", async () => {
    await make(); portal.barred = [`${APP}/${KEY}.forms table.requests`];
    await click(button("More for Ask for help")); await click(button("Remove for everyone"));
    expect(room("forms")).toEqual({});
    expect(toasts.value.at(-1)?.text).toContain("Removed “Ask for help”");
  });
  it("is not offered to somebody without an app that shares its records", async () => {
    await as("u_priya"); await open();
    expect(words()).toContain("There is none here yet");
    expect(button("Make a form")).toBeUndefined();
  });
});

describe("filling one in without the app", () => {
  it("adds a record as the app's own page does, with who asked, and lists it under Your requests", async () => {
    await make(); await ask();
    const [id, e] = record();
    expect(e).toMatchObject({ by: "u_priya", value: { request: "My screen flickers", askedBy: "Priya", status: "New", takenBy: "", due: null, addedBy: "Priya", addedById: "u_priya" } });
    expect(room("requests")).toMatchObject({ [`r:requests:${id}`]: { by: "u_priya", value: { person: "u_priya", record: id, title: "My screen flickers" } } });
    expect(words()).toContain("Your request is in Desk");
    await click(button("See it"));
    expect(words()).toContain("Nobody has taken it yet");
    await click(button("Back"));
    expect(words()).toContain("Your requests");
    expect(row("My screen flickers")?.textContent).toContain("New");
  });
  it("says which moment a time in it is, and shows it on the reader's own clock", async () => {
    await make();
    // The same form with a day and a time asked for.
    const e = must(room("forms")[formId()]), v = e.value as { asks: { id: string }[]; into: { fields: MadeField[] } };
    e.value = { ...v, asks: [...v.asks.filter((a) => a.id !== "due"), { id: "due", label: "By when?" }], into: { ...v.into, fields: v.into.fields.map((x) => (x.name === "due" ? { ...x, type: "datetime" } : x)) } };
    delete portal.rooms[`${APP}/${KEY}.forms`]?.["table.requests"];
    await as("u_priya"); await open(); await click(row("Ask for help")); await type("What do you need?", "A room"); await type("By when?", "2026-03-31T10:00"); await click(button("Send request"));
    const sent = record()[1].value as Record<string, string>;
    expect(sent.due).toBe("2026-03-31T10:00");
    expect(sent["~at:due"]).toMatch(/^2026-03-31T10:00[+-]\d\d:\d\d$/);
    // Somebody whose clock is elsewhere set it again: 23:30 in Kiribati is 09:30 the same day in UTC.
    sent.due = "2026-04-02T23:30"; sent["~at:due"] = "2026-04-02T23:30+14:00"; readAnew();
    await click(button("See it"));
    expect(words()).toContain(new Date("2026-04-02T09:30Z").toLocaleString(undefined, { day: "numeric", month: "long", year: "numeric", hour: "numeric", minute: "2-digit" }));
  });
  it("does not add a second one when the answer was lost on the way and it is sent again", async () => {
    await make(); await as("u_priya"); await open(); await click(row("Ask for help")); await type("What do you need?", "A lamp");
    portal.lost = true;
    await click(button("Send request"));
    expect(words()).toContain("Mini could not reach your team. Try again.");
    await click(button("Send request"));
    expect(words()).toContain("Your request is in Desk");
    expect(Object.keys(room("t-requests"))).toHaveLength(1);
  });
  it("keeps what was written when a teammate changes or closes the form meanwhile, and sends nothing unseen", async () => {
    await make(); await as("u_priya"); await open(); await click(row("Ask for help")); await type("What do you need?", "A lamp");
    const e = must(room("forms")[formId()]).value as object;
    put("forms", formId(), { ...e, name: "Ask us", at: Date.now() + 5 }, "u_ben");
    await click(button("Send request"));
    expect(words()).toContain("This form was changed while it was open.");
    expect((document.getElementById(field("What do you need?")) as HTMLInputElement).value).toBe("A lamp");
    expect(room("t-requests")).toEqual({});
    put("forms", formId(), { ...e, shut: true, at: Date.now() + 9 }, "u_ben");
    await click(button("Send request"));
    expect(words()).toContain("This form takes no requests for now.");
    expect(room("t-requests")).toEqual({});
  });
  it("leaves viewers looking: they see the form and cannot send it", async () => {
    await make(); await as("u_ben", { role: "viewer" }); await open();
    expect(words()).toContain("You can look at Studio and not add to it");
    await click(row("Ask for help"));
    expect(button("Send request")).toBeUndefined();
    expect(document.getElementById(field("What do you need?"))).toHaveProperty("disabled", true);
  });
  it("says so where the app does not let this person add records", async () => {
    await make(); portal.barred = [`${APP}/${KEY}.t-requests`]; await ask();
    expect(words()).toContain("In Desk, you can't add requests. Whoever manages the app says who can.");
    expect(room("requests")).toEqual({});
  });
  it("says before anything is written that the app lets this person only look, and offers only what they may change", async () => {
    await make(); portal.can = "view"; await as("u_priya", { app: true }); await open();
    expect(button("New form")).toBeUndefined();
    await click(button("More for Ask for help"));
    expect([button("Copy link"), button("Change this form"), button("Stop taking requests"), button("Remove for everyone")].map(Boolean)).toEqual([true, false, false, false]);
    await click(button("More for Ask for help")); await click(row("Ask for help"));
    expect(words()).toContain("You can look at the requests in Desk and not add to them.");
    expect(button("Send request")).toBeUndefined();
    // Whoever may add sends, makes forms, and changes the ones they made.
    portal.can = "add"; await as("u_priya", { app: true }); await open();
    expect(button("New form")).toBeTruthy();
    await click(button("More for Ask for help")); expect(button("Change this form")).toBeUndefined();
    await as("u_asha", { app: true }); await open(); await click(button("More for Ask for help"));
    expect(button("Change this form")).toBeTruthy();
    await ask(); expect(Object.keys(room("t-requests"))).toHaveLength(1);
  });
  it("says nothing of an app whose records are not this person's to see, or not shared any more", async () => {
    await make(); portal.closed = [`${APP}/`]; await as("u_priya"); await open();
    expect(words()).not.toMatch(/Desk|Ask for help|could not reach/);
    portal.closed = []; put("sharing", "sharing", { on: false, at: 2 }, "u_asha"); await as("u_priya"); await open();
    expect(words()).not.toMatch(/Desk|Ask for help/);
  });
  it("shows nothing of a form that is not one, and still the others", async () => {
    await make(); const e = must(room("forms")[formId()]).value as { into: object };
    put("forms", "form.badbad", { ...e, name: "Bad", into: { ...e.into, appId: "dev.mini.notes" } }, "u_ben");
    await as("u_priya"); await open();
    expect(words()).toContain("Ask for help");
    expect(words()).not.toContain("Bad");
  });
});

describe("following it", () => {
  const change = (patch: object, by = "u_ben") => { const [id, e] = record(); put("t-requests", id, { ...(e.value as object), ...patch }, by); };
  const news = async (own = false) => { toasts.value = []; await act(async () => { await look(PLACE, own); }); return toasts.value.map((t) => t.text); };
  it("tells the asker when it moves, is taken, is written on and is removed, each once", async () => {
    await make(); await ask();
    expect(await news()).toEqual([]);
    change({ status: "In progress", takenBy: "Ben" });
    expect(await news()).toEqual(["“My screen flickers” is now: In progress. Ben has it"]);
    expect(await news()).toEqual([]);
    put("comments", "c-1", { t: "requests", r: record()[0], text: "After lunch.", by: "Ben" }, "u_ben");
    put("comments", "c-2", { t: "requests", r: "another", text: "Not theirs.", by: "Ben" }, "u_ben");
    expect(await news()).toEqual(["Ben wrote on “My screen flickers”: After lunch."]);
    delete room("t-requests")[record()[0]];
    expect(await news()).toEqual(["“My screen flickers” was removed from Desk."]);
    expect(followed()).toEqual([]);
  });
  it("says nothing of what they did themselves, to anybody else on this computer, or when nobody answers", async () => {
    await make(); await ask();
    change({ status: "Done" }, "u_priya");
    expect(await news(true)).toEqual([]);
    change({ status: "New" }); portal.down = true;
    expect(await news()).toEqual([]);
    portal.down = false; await as("u_ben");
    expect(await news()).toEqual([]);
    await as("u_priya");
    expect(await news()).toEqual(["“My screen flickers” is now: New"]);
  });
  it("stops asking once it is not theirs to see", async () => {
    await make(); await ask(); portal.closed = [`${APP}/`];
    expect(await news()).toEqual([]);
    expect(followed()).toEqual([]);
  });
  it("hears of it by itself", async () => {
    await make(); await ask(); toasts.value = []; change({ status: "Done" });
    vi.useFakeTimers();
    for (const tap of eventTaps) tap({ type: "portal.collab.ops", account: "acc", orgId: "org", target: { id: `${APP}/${KEY}.t-requests` }, scope: { kind: "workspace", workspaceId: "ws" }, data: {} } as never);
    await vi.advanceTimersByTimeAsync(1_200); vi.useRealTimers(); await flush();
    expect(toasts.value.map((t) => t.text)).toEqual(["“My screen flickers” is now: Done"]);
    await act(async () => { must(toasts.value[0]).onAction?.(); }); await flush();
    expect(words()).toContain("Ask for help · Desk");
  });
  it("lets the asker write on it, where the app keeps its comments", async () => {
    await make(); await ask(); await click(button("See it"));
    const box = must(dialog()?.querySelector("textarea")) as HTMLTextAreaElement;
    await act(async () => { box.value = "It is worse now."; box.dispatchEvent(new Event("input", { bubbles: true })); });
    await click(button("Add comment")); await flush();
    expect(Object.values(room("comments")).map((e) => [e.by, e.value])).toEqual([["u_priya", { t: "requests", r: record()[0], text: "It is worse now.", by: "Priya" }]]);
    expect(words()).toContain("It is worse now.");
  });
});

describe("when its form is removed", () => {
  it("still says how what was asked for goes, and the form is there again at once when it is put back", async () => {
    await make(); await ask(); await as("u_asha", { app: true }); await open();
    await click(button("More for Ask for help")); await click(button("Remove for everyone")); const undo = must(toasts.value.at(-1)).onAction;
    await as("u_priya"); await open();
    expect(row("Ask for help")).toBeUndefined();
    expect(row("My screen flickers")?.textContent).toMatch(/Desk.*New/);
    await act(async () => { undo?.(); for (const tap of eventTaps) tap({ type: "portal.collab.ops", account: "acc", orgId: "org", target: { id: `${APP}/${KEY}.forms` }, scope: { kind: "workspace", workspaceId: "ws" }, data: {} } as never); await new Promise((r) => setTimeout(r, 400)); }); await flush();
    expect(row("Ask for help")).toBeTruthy();
  });
});

describe("getting there", () => {
  it("opens from the search, and closes with its workspace", async () => {
    await as("u_priya");
    await act(async () => { must(STARTER_COMMANDS.requestForms)(); }); await flush();
    expect(formsSheet.value).not.toBeNull();
    await act(async () => { contexts.value = { active: { workspace: "local:me" }, local: [{ id: "local:me", name: "Mine" }], accounts: [] } as never; });
    expect(formsSheet.value).toBeNull();
  });
  it("opens from a link without the app, only for its own workspace's people and only from inside Mini", async () => {
    await make(); const link = `mini://open?app=${APP}&item=${formId()}&ws=ws`;
    await as("u_priya");
    expect(linkRow(link, new Map())).toMatchObject({ title: "Open the request form", data: { url: link } });
    expect(openLink(link, "outside")).toBe(false);
    expect(formsSheet.value).toBeNull();
    await act(async () => { openLink(link); }); await flush();
    expect(words()).toContain("What do you need?");
    await act(async () => { closeForms(); openLink(link.replace("ws=ws", "ws=other")); }); await flush();
    expect(formsSheet.value).toBeNull();
  });
  it("says so for a form that was removed", async () => {
    await make(); await as("u_priya"); await open({ app: APP, form: "form.gone00" });
    expect(words()).toContain("This form is not here");
  });
});
