// @vitest-environment happy-dom
// What people ask of an app that a teammate made with the Builder, against a small stand-in for the Portal: what somebody who uses the
// app writes and sends, what somebody who may only look can do, and what whoever made it sees, answers and takes to the Builder.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { appKey } from "@mini/types/appAsks";
import { appAsksSheet, appAskedAbout, asksLabel, canAskAbout, openAppAsks } from "../state/appAsksOpen";
import { answerWords, answeredInBuilder, askWords, placeFor, placesOf } from "../state/appAsksStore";
import { countOpen, resetAppUseForTests, useOf, useWords } from "../state/appUse";
import { resetAskedForTests } from "../state/askedRoom";
import type { InboxItem } from "../state/inboxLogic";
import { showOpen } from "../state/peopleHere";
import { readAnew } from "../state/sameRead";
import { apps, connection, contexts, eventTaps, layout, toasts } from "../state/store";
import { AppAsksDialog } from "./AppAsksDialog";
import { InboxAppAsk } from "./InboxAppAsk";

const APP = "com.acme.stock-a1b2c3", NAME = "Stock count", ask = (id: string, by: string) => `ask~${id}~${by}`;
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not there"); return v; };
type Entry = { value: unknown; seq: number; by: string; at: number };
const portal = vi.hoisted(() => ({ me: "u_ben", publisher: "u_asha", room: {} as Record<string, Entry>, seq: 0, writes: 0, sent: [] as { to: string; body: string; subject: string }[], noMail: false, down: false, denied: false, calls: [] as string[], use: null as unknown, version: "0.2.0", subject: undefined as string | undefined }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>(), err = (status: number, code: string, message = "no") => new m.HostError(status, { code, message } as never);
  const req = async (method: string, path: string, body?: { ops: { op: string; id: string; value?: unknown; ifSeq?: number }[] }) => {
    await Promise.resolve();
    if (!path.includes("team-apps")) return { head: 0, entries: {} };
    if (portal.down) throw err(502, "upstream_error");
    if (method === "GET") return { head: portal.seq, entries: structuredClone(portal.room) };
    if (portal.denied) throw err(403, "forbidden");
    const applied: object[] = [], rejected: object[] = [];
    portal.writes++;
    (body?.ops ?? []).forEach((op, i) => {
      if (op.ifSeq !== undefined && op.ifSeq !== (portal.room[op.id]?.seq ?? 0)) { rejected.push({ i, code: "conflict" }); return; }
      portal.seq++;
      if (op.op === "set") portal.room[op.id] = { value: op.value, seq: portal.seq, by: portal.me, at: Date.now() }; else delete portal.room[op.id];
      applied.push({ i, seq: portal.seq });
    });
    return { applied, rejected };
  };
  const members = { members: [{ userId: "u_ben", name: "Ben" }, { userId: "u_asha", name: "Asha" }, { userId: "u_leo", name: "Leo" }] };
  const whoOf = (path: string) => /conversations\/([^/]+)/.exec(path)?.[1] ?? "";
  const call = async (_a: string, method: string, path: string, body?: { members?: string[]; body?: string; subject?: string }) => {
    await Promise.resolve(); portal.calls.push(`${method} ${path}`);
    if (path.endsWith("/members")) return members;
    if (path.endsWith("/versions")) return { versions: [{ version: portal.version, listings: [{ scopeKind: "workspace", scopeId: "acc/ws", status: "approved" }] }] };
    if (path.endsWith("/use")) { if (method === "POST") return { counted: true }; if (portal.use === null) throw err(404, "not_found"); return portal.use; }
    if (path === "health") return { features: ["app.use"] };
    if (path.startsWith("packages/")) return { package: { id: APP, name: NAME }, latestVersion: portal.version, isPublisher: portal.me === portal.publisher, publisher: { id: portal.publisher, name: "Asha" } };
    if (path.endsWith("/conversations")) { if (portal.noMail) throw err(403, "forbidden", "Messages are off."); return { conversation: { id: String(body?.members?.[0]).slice(5) } }; }
    if (path.includes("/messages") && method === "POST") { portal.sent.push({ to: whoOf(path), body: String(body?.body), subject: String(body?.subject) }); return {}; }
    if (path.includes("/messages")) return { messages: [{ id: "m1", conversation: "c1", seq: 1, from: "user:u_ben", body: "Hi", hops: 0, at: 1, ...(portal.subject ? { subject: portal.subject } : {}) }] };
    return {};
  };
  return { ...m, req, api: { ...m.api, portal: call } };
});
const builder = vi.hoisted(() => ({ home: false, sent: [] as unknown[][], opens: true }));
vi.mock("../state/builderHook", async (orig) => ({ ...(await orig<typeof import("../state/builderHook")>()), hasLocalHome: () => builder.home, builderInstalled: () => true, changeAskedInBuilder: (...a: unknown[]) => { builder.sent.push(a); return builder.opens; } }));

let root: HTMLElement;
const flush = (ms = 8) => act(async () => { await new Promise((r) => setTimeout(r, ms)); for (let i = 0; i < 40; i++) await Promise.resolve(); });
const dialog = () => document.querySelector<HTMLElement>("[role=dialog]");
const button = (name: string, from: ParentNode | null = dialog()) => [...must(from).querySelectorAll("button")].find((b) => b.textContent === name || b.getAttribute("aria-label") === name);
const click = async (el: HTMLElement | null | undefined) => { await act(async () => { must(el).focus(); must(el).click(); }); await flush(); };
const type = async (v: string, label?: string) => { const el = must([...must(dialog()).querySelectorAll("textarea")].find((t) => !label || t.labels?.[0]?.textContent?.includes(label))); await act(async () => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const pick = (name: string) => click([...must(dialog()).querySelectorAll<HTMLElement>("[role=radio]")].find((r) => r.textContent === name));
const tree = (role = "member", org = "member") => ({ active: { account: "acc", org: "org", workspace: "acc/ws" }, local: [], accounts: [{ id: "acc", status: "online", user: { id: portal.me, name: portal.me === "u_asha" ? "Asha" : "Ben" }, orgs: [{ id: "org", name: "Acme", role: org, workspaces: [{ id: "acc/ws", name: "Design", role, projects: [] }, { id: "acc/two", name: "Sales", role, projects: [] }] }] }] }) as never;
const put = (id: string, value: unknown, by: string, at = Date.now()) => { portal.room[id] = { value, seq: ++portal.seq, by, at }; };
const asked = (id: string, by: string, text: string, more = {}) => put(ask(id, by), { v: 1, text, by: by === "u_leo" ? "Leo" : "Ben", about: { app: APP, name: NAME }, ...more }, by);
const wants = (id: string, of: string, by: string) => put(`want~${ask(id, of)}~${by}`, { v: 1, ask: ask(id, of), by: "x" }, by);
const said = (id: string, of: string, more = {}, by = "u_asha") => put(`make~${ask(id, of)}~${by}`, { v: 1, ask: ask(id, of), by: "Asha", as: appKey(APP, by), ...more }, by);
const made = { id: APP, enabled: true, version: "0.1.0", source: "file", manifest: { id: APP, name: NAME, version: "0.1.0", publisher: { id: "acme", name: "Acme" } } };
const enter = async (who = "u_ben", role = "member", org = "member") => { portal.me = who; builder.home = who === "u_asha"; await act(async () => { contexts.value = tree(role, org); render(h(AppAsksDialog, {}), root); openAppAsks(APP); }); await flush(); await flush(); };

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  Object.assign(portal, { me: "u_ben", room: {}, seq: 0, writes: 0, sent: [], noMail: false, down: false, denied: false, calls: [], use: null, version: "0.2.0", subject: undefined });
  Object.assign(builder, { home: false, sent: [], opens: true });
  localStorage.clear(); readAnew(); resetAskedForTests(); resetAppUseForTests(); appAsksSheet.value = null; toasts.value = []; apps.value = [made] as never; layout.value = { mode: 1, items: [] } as never;
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); });

describe("somebody who uses the app", () => {
  it("says what is wrong, on the team's list and as a message to whoever made it", async () => {
    await enter();
    expect(dialog()?.textContent).toContain("Tell Asha about Stock count");
    expect(dialog()?.textContent).toContain("Asha gets this as a message from you, with your version of the app. Everyone in Design can read it in this list.");
    expect(document.activeElement?.tagName).toBe("TEXTAREA");
    expect(button("Send")?.disabled).toBe(true);
    await type("A row is gone after Back"); await click(button("Send"));
    const [[id, e]] = Object.entries(portal.room);
    expect(id).toMatch(/^ask~[a-z0-9]{12}~u_ben$/);
    expect(e.value).toEqual({ v: 1, kind: "problem", text: "A row is gone after Back", by: "Ben", about: { app: APP, name: NAME }, version: "0.1.0" });
    expect(portal.sent).toEqual([{ to: "u_asha", body: "Something is wrong in Stock count (version 0.1.0): A row is gone after Back", subject: `mini.app-ask: ${APP}` }]);
    expect(toasts.value.map((t) => t.text)).toEqual(["Asha has your message"]);
    // What was said is on the list now, with the way to take it back and to put it there again.
    expect(dialog()?.querySelector(".ask")?.textContent).toContain("A row is gone after Back");
    await click(button("Take back: A row is gone after Back"));
    expect(portal.room).toEqual({});
    await act(async () => { must(toasts.value.find((t) => t.undo)).onAction?.(); }); await flush();
    expect(Object.keys(portal.room)).toEqual([id]);
  });
  it("keeps what was typed when the window is closed or the Portal does not answer", async () => {
    await enter(); await pick("Something should change"); await type("Weeks from Sunday");
    portal.denied = true; await click(button("Send"));
    expect(dialog()?.querySelector("[role=alert]")?.textContent).toBeTruthy();
    expect(portal.sent).toEqual([]);
    await click(button("Close")); await act(async () => { openAppAsks(APP); }); await flush();
    expect(dialog()?.querySelector("textarea")?.value).toBe("Weeks from Sunday");
    portal.denied = false; await click(button("Send"));
    expect(portal.sent[0]?.body).toBe("Could you change something in Stock count? Weeks from Sunday");
  });
  it("sees what was asked already, and wants it too instead of asking again", async () => {
    asked("a", "u_leo", "Sort by name");
    await enter();
    expect(dialog()?.textContent).toContain("Asked already");
    await click(button("I want this too: Sort by name"));
    expect(portal.room[`want~${ask("a", "u_leo")}~u_ben`]?.value).toEqual({ v: 1, ask: ask("a", "u_leo"), by: "Ben" });
    expect(button("I want this too: Sort by name")?.getAttribute("aria-pressed")).toBe("true");
    expect(portal.sent).toEqual([]);
    await click(button("I want this too: Sort by name"));
    expect(Object.keys(portal.room)).toEqual([ask("a", "u_leo")]);
    // Whoever made it is the one who answers.
    for (const b of ["Change this in Builder: Sort by name", "Answer: Sort by name", "Take back: Sort by name"]) expect(button(b)).toBeUndefined();
  });
  it("asks once more when what was fixed still happens", async () => {
    asked("a", "u_ben", "Totals are off", { kind: "problem", version: "0.1.0" }); said("a", "u_ben", { done: true, version: "0.2.0" }); asked("b", "u_leo", "A map"); said("b", "u_leo", { no: "Too big" });
    await enter();
    // What became of one's own stands under the box, and what others were told is one press away.
    expect(dialog()?.textContent).toContain("Answered for you");
    expect(dialog()?.textContent).not.toContain("Not now: Too big");
    await click(button("See all 2 that were asked"));
    expect(dialog()?.textContent).toContain("Not now: Too big");
    expect(dialog()?.textContent).toContain("Fixed, in version 0.2.0");
    await click(button("It still happens: Totals are off")); await type("Totals are off by one"); await click(button("Send again"));
    expect(Object.keys(portal.room).filter((k) => k.startsWith("ask~a"))).toEqual([ask("a", "u_ben")]);
    expect(portal.sent[0]?.body).toBe("This still happens in Stock count (version 0.1.0): Totals are off by one");
    expect(button("Take back: Totals are off by one")).toBeTruthy();
  });
  it("says so when the list has it and the message did not go", async () => {
    portal.noMail = true; await enter(); await type("Crashes"); await click(button("Send"));
    expect(Object.keys(portal.room)).toHaveLength(1);
    expect(toasts.value[0]?.text).toMatch(/^It is on the team's list, but Asha got no message:/);
  });
});

describe("somebody who may only look", () => {
  it("writes nothing on the team's list, and still reaches whoever made the app", async () => {
    asked("a", "u_leo", "Sort by name");
    await enter("u_ben", "viewer");
    expect(dialog()?.textContent).toContain("Your team's list does not show it, because you can only look at Design.");
    expect(button("I want this too: Sort by name")).toBeUndefined();
    await type("Too small to read"); await click(button("Send"));
    expect(portal.writes).toBe(0);
    expect(portal.sent.map((s) => s.to)).toEqual(["u_asha"]);
    expect(dialog()).toBeNull();
  });
  it("gives a guest the words to send their own way, since a guest writes no messages here", async () => {
    const copied = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    await enter("u_ben", "viewer", "guest");
    expect(dialog()?.textContent).toContain("Guests cannot write messages here. Copy these words, and send them to Asha your own way.");
    expect(button("Send")).toBeUndefined();
    await type("Too small to read"); await click(button("Copy"));
    expect(copied.mock.calls).toEqual([["Something is wrong in Stock count (version 0.1.0): Too small to read"]]);
    expect([portal.writes, portal.sent.length, dialog()]).toEqual([0, 0, null]);
    copied.mockRestore();
  });
});

describe("whoever made it", () => {
  it("needs no copy of the app: only shared from the Builder, it has its name and the way to change it", async () => {
    asked("a", "u_ben", "Totals are off");
    apps.value = [];
    await enter("u_asha");
    expect(dialog()?.textContent).toContain("What people ask for in Stock count");
    expect(button("Change this in Builder: Totals are off")).toBeDefined();
  });
  it("sees how much it is used as numbers, and takes an ask to the Builder", async () => {
    asked("a", "u_ben", "Totals are off", { kind: "problem", version: "0.1.0" }); wants("a", "u_ben", "u_leo");
    portal.use = { now: { from: 3, few: true }, weeks: [{ from: 2, people: 7 }, { from: 1, people: 4 }] };
    await enter("u_asha");
    expect(dialog()?.textContent).toContain("What people ask for in Stock count");
    expect(dialog()?.querySelector(".ask-use")?.textContent).toContain("7 people opened it last week, 4 people the week before. Fewer than 3 people so far this week.");
    expect(dialog()?.querySelector(".ask-use")?.textContent).toContain("Only numbers, never who.");
    expect(dialog()?.querySelector(".ask")?.textContent).toContain("Version 0.1.0");
    expect(dialog()?.textContent).toContain("Leo wants this too");
    expect(dialog()?.querySelector("textarea")).toBeNull();
    await click(button("Change this in Builder: Totals are off"));
    expect(builder.sent).toEqual([[APP, "Totals are off", ask("a", "u_ben")]]);
    expect(portal.room[`make~${ask("a", "u_ben")}~u_asha`]?.value).toEqual({ v: 1, ask: ask("a", "u_ben"), by: "Asha", as: appKey(APP, "u_asha") });
    // Being worked on is on the list. Nobody gets a message before there is an answer.
    expect(portal.sent).toEqual([]);
    expect(dialog()).toBeNull();
  });
  it("answers, and everybody who asked gets a message", async () => {
    asked("a", "u_ben", "Totals are off", { kind: "problem", version: "0.1.0" }); wants("a", "u_ben", "u_leo"); asked("b", "u_leo", "Make it blue");
    await enter("u_asha");
    await click(button("Answer: Totals are off")); await click(button("Tell 2 people"));
    expect(portal.sent.map((s) => [s.to, s.body])).toEqual([["u_ben", "Fixed in Stock count: “Totals are off”."], ["u_leo", "Fixed in Stock count: “Totals are off”."]]);
    await click(button("Answer: Make it blue")); await pick("Not now");
    expect(button("Tell Leo")?.disabled).toBe(true);
    await type("After the count in May", "Why not now?"); await click(button("Tell Leo"));
    expect(portal.sent.at(-1)?.body).toBe("Not now for Stock count: “Make it blue”. After the count in May");
    expect(dialog()?.textContent).toContain("Not now: After the count in May");
    expect(dialog()?.textContent).toContain("Nothing is waiting");
  });
  it("says so when the numbers are not kept there, or nobody else has the app", async () => {
    portal.use = { now: null, weeks: [] };
    await enter("u_asha");
    expect(dialog()?.querySelector(".ask-use")?.textContent).toContain("Nothing to count yet. Today's use shows here from tomorrow.");
    expect(dialog()?.textContent).toContain("Nobody has asked for anything");
  });
  it("tells those who asked when the Builder answered, and nobody while it is only worked on", async () => {
    asked("a", "u_ben", "Totals are off", { kind: "problem", version: "0.1.0" }); said("a", "u_ben", { done: true });
    portal.me = "u_asha"; contexts.value = tree();
    expect(await answeredInBuilder(APP, ask("a", "u_ben"))).toEqual({ told: 1, missed: 0 });
    expect(portal.sent[0]?.to).toBe("u_ben");
  });
});

it("says when the list could not be read, and keeps what it had", async () => {
  asked("a", "u_leo", "Sort by name");
  await enter("u_asha"); portal.down = true;
  await act(async () => { for (const t of eventTaps) t({ type: "events.lagged" } as never); }); await flush(120);
  expect(dialog()?.textContent).toContain("This list may not be up to date.");
  expect(dialog()?.textContent).toContain("Sort by name");
});

describe("where it is asked, and in which words", () => {
  it("is for apps made with the Builder, by a person with a team account", () => {
    contexts.value = tree();
    expect(canAskAbout(made as never)).toBe(true);
    // As a teammate has it: from the Portal it was shared through.
    expect(canAskAbout({ ...made, source: "portal:acct_1" } as never)).toBe(true);
    expect(canAskAbout({ ...made, source: "portal:acct_1", manifest: { ...made.manifest, publisher: { id: "someone" } } } as never)).toBe(false);
    expect(canAskAbout({ ...made, id: "dev.mini.notes" } as never)).toBe(false);
    contexts.value = { active: {}, local: [], accounts: [] } as never;
    expect(canAskAbout(made as never)).toBe(false);
    expect(asksLabel(APP)).toBe("Report a problem or ask for a change…");
    builder.home = true; expect(asksLabel(APP)).toBe("What people ask for…");
  });
  it("asks in the place in front, or else where this person may write", () => {
    contexts.value = tree();
    const all = placesOf(contexts.value, "acc", [{ scopeKind: "org", scopeId: "org" }]), [design, sales] = all;
    expect(all.map((p) => p.label)).toHaveLength(2);
    expect(placesOf(contexts.value, "acc", [{ scopeKind: "workspace", scopeId: "ws" }])).toHaveLength(1);
    expect(placeFor(all, sales)).toBe(sales);
    expect(placeFor([design], sales)).toBe(design);
    expect(placeFor([{ ...design, capabilities: { ...design.capabilities, canWrite: false } }, sales], null)).toBe(sales);
  });
  it("names the version only where it helps, and when people get what was fixed", () => {
    const app = { name: NAME, version: "0.1.0" }, a = { text: "x", version: "0.2.0", kind: "problem" as const };
    expect(askWords(app, { kind: "change", text: "Bigger" })).toBe("Could you change something in Stock count? Bigger");
    expect(answerWords({ name: NAME, shared: true, latest: "0.2.0" }, a, { is: "in" })).toBe("Fixed in Stock count: “x”. You get it with the next version.");
    expect(answerWords({ name: NAME, shared: false }, { ...a, text: "It is slow." }, { is: "no", why: "In May" })).toBe("Not now for Stock count: “It is slow”. In May");
    expect(answerWords({ name: NAME, shared: true, latest: "0.10.0" }, a, { is: "in" })).toBe("Fixed in Stock count: “x”.");
  });
  it("finds the app in the subject of a message, and nothing in any other subject", () => {
    expect(appAskedAbout(`mini.app-ask: ${APP}`)).toBe(APP);
    for (const s of [undefined, "Lunch", "mini.app-ask: ../x", `mini.app-ask: ${"a".repeat(120)}`]) expect(appAskedAbout(s)).toBeNull();
  });
  it("leads from the message to the list", async () => {
    const it = { key: "k", account: "acc", org: "org", note: { kind: "message", why: "direct", conversationId: "c1", createdAt: "2026-12-28T10:00:00Z" } } as unknown as InboxItem;
    contexts.value = tree(); connection.value = "online" as never;
    await act(async () => { render(h(InboxAppAsk, { it, fresh: true }), root); }); await flush();
    expect(root.textContent).toBe("");
    portal.subject = `mini.app-ask: ${APP}`; readAnew();
    await act(async () => { render(h(InboxAppAsk, { it: { ...it, key: "k2" }, fresh: true }), root); }); await flush();
    await click(button("See what people ask for in Stock count", root));
    expect(appAsksSheet.value?.appId).toBe(APP);
  });
});

describe("whether an app is used", () => {
  const counts = () => portal.calls.filter((c) => c.endsWith("/use")).length;
  const at = () => { contexts.value = tree(); connection.value = "online" as never; layout.value = { mode: 1, items: [{ appId: APP }, { appId: "dev.mini.notes" }] } as never; };
  it("is told once a day, and not by somebody who does not show what they have open", async () => {
    at(); const was = showOpen.value;
    showOpen.value = null as never; countOpen(); showOpen.value = false as never; countOpen(); await flush();
    expect(counts()).toBe(0);
    showOpen.value = true as never; countOpen(); countOpen(); await flush(); countOpen(); resetAppUseForTests(); countOpen(); await flush();
    expect(portal.calls.filter((c) => c.endsWith("/use"))).toEqual([`POST packages/${APP}/use`]);
    showOpen.value = was;
  });
  it("reads numbers only, and says small ones as few", () => {
    expect(useOf({ now: { from: 9, few: true, who: ["Ben"] }, weeks: [{ from: 1, people: 2.9 }, { from: 5, people: 6 }, { from: "x" }, null] })).toEqual({ now: { from: 9, people: 0, few: true }, weeks: [{ from: 5, people: 6, few: false }, { from: 1, people: 2, few: false }] });
    expect(useOf("no")).toEqual({ now: null, weeks: [] });
    expect(useWords({ now: null, weeks: [{ from: 1, people: 0, few: false }] })).toBe("Nobody opened it last week.");
  });
});
