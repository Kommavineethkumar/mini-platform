// @vitest-environment happy-dom
// A look back, in the shell against a small stand-in for the Portal: what Home and the dialog say, the three questions one after the
// other, "Me too", the task a note becomes, and what somebody who may only look sees. state/lookBacks.e2e.test.ts does the same with
// several people on the real Portal.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { lookKey, lookValue, nextKey, nextValue, noteKey, noteValue, tooKey, tooValue, type Part } from "@mini/types/lookBacks";
import { onAskedEvent, resetAskedForTests, wireAsked } from "../state/askedRoom";
import { TEAMBOARD_APP } from "../state/inboxLogic";
import { looksSheet, openLooks, resetLooksForTests, wireLooks, type LookAt } from "../state/lookBackStore";
import { homesUp } from "../state/pollsStore";
import { readAnew } from "../state/sameRead";
import { apps, contexts, layout, status, toasts } from "../state/store";
import { HomeLookBacks } from "./HomeLookBacks";
import { LookBackDialog } from "./LookBackDialog";
import { STARTER_PALETTE_COMMANDS } from "./starterCommands";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not there"); return v; };
type Entry = { value: unknown; seq: number; by: string; at: number };
const portal = vi.hoisted(() => ({ room: {} as Record<string, Entry>, seq: 0, down: false, noBoard: false, tasks: [] as Record<string, unknown>[] }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const req = async (method: string, path: string, body?: { ops: { op: string; id: string; value?: unknown; ifSeq?: number }[] }) => {
    await Promise.resolve();
    if (portal.down) throw new m.HostError(502, { code: "upstream_error", message: "down" } as never);
    if (!path.includes("asked")) return { head: 0, entries: {} };
    if (method === "GET") return { head: portal.seq, entries: structuredClone(portal.room) };
    const applied: object[] = [], rejected: object[] = [];
    (body?.ops ?? []).forEach((op, i) => {
      if (op.ifSeq !== undefined && op.ifSeq !== (portal.room[op.id]?.seq ?? 0)) { rejected.push({ i, code: "conflict" }); return; }
      portal.seq++;
      if (op.op === "set") portal.room[op.id] = { value: op.value, seq: portal.seq, by: "u_me", at: Date.now() }; else delete portal.room[op.id];
      applied.push({ i, seq: portal.seq });
    });
    return { applied, rejected };
  };
  const people = [{ id: "u_me", name: "Ben" }, { id: "u_asha", name: "Asha" }, { id: "u_leo", name: "Leo" }], members = { members: people.map((p) => ({ userId: p.id, name: p.name })) };
  return { ...m, req, api: { ...m.api, portal: async (_a: string, method: string, path: string, body?: Record<string, unknown>) => {
    await Promise.resolve();
    if (method === "POST" && path.endsWith("/tasks")) { const task = { id: `t${portal.tasks.length + 1}`, column: "todo", ...body }; portal.tasks.push(task); return { task }; }
    if (portal.noBoard) throw new m.HostError(502, { code: "upstream_error", message: "down" } as never);
    if (path.includes("/board")) return { board: { columns: [{ id: "todo" }, { id: "done" }] }, tasks: portal.tasks, people };
    return path.endsWith("/members") ? members : {};
  } } };
});

let root: HTMLElement;
const flush = (ms = 8) => act(async () => { await new Promise((r) => setTimeout(r, ms)); for (let i = 0; i < 40; i++) await Promise.resolve(); });
const dialog = () => document.querySelector<HTMLElement>("[role=dialog]");
const button = (name: string, from: ParentNode | null = dialog()) => [...must(from).querySelectorAll("button")].find((b) => b.textContent === name || b.getAttribute("aria-label") === name);
const click = async (el: HTMLElement | null | undefined) => { await act(async () => { must(el).focus(); must(el).click(); }); await flush(); };
const type = async (sel: string, v: string) => { const el = must(dialog()?.querySelector<HTMLInputElement>(sel)); await act(async () => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const menu = async (note: string, item: string) => { await click(button(`Options for: ${note}`)); await click([...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((b) => b.textContent?.includes(item))); };
const home = () => root.querySelector<HTMLElement>("[data-home=looks]");
const title = () => dialog()?.querySelector("h2")?.textContent;
const notes = (part: Part) => [...(dialog()?.querySelectorAll(`[data-part=${part}] .look-note > p`) ?? [])].map((p) => p.textContent);
const tree = (role: string) => ({
  active: { account: "acc", org: "org", workspace: "acc/ws" }, local: [{ id: "local:me", name: "Mine" }],
  accounts: [{ id: "acc", status: "online", user: { id: "u_me", name: "Ben" }, orgs: [{ id: "org", name: "Acme", role: "member", workspaces: [{ id: "acc/ws", name: "Design", role, projects: [] }] }] }],
}) as never;
const show = async (quiet = false) => { await act(async () => { render(h("div", {}, h(HomeLookBacks, { quiet }), h(LookBackDialog, {})), root); }); await flush(); };
const open = async (how: LookAt = {}) => { await act(async () => { openLooks(undefined, how); }); await flush(); };
const put = (id: string, value: unknown, by: string, at = Date.now()) => { portal.room[id] = { value, seq: ++portal.seq, by, at }; return { op: "set", id, value, by, at, seq: portal.seq }; };
const looks = (id: string, by = "u_asha", more: object = {}, at = Date.now()) => put(lookKey(id, by), lookValue({ about: `Launch ${id}`, byName: by === "u_asha" ? "Asha" : "Ben", asked: at, ...more }), by, at);
const wrote = (id: string, by: string, n: string, text: string, part: Part = "well") => put(noteKey(id, by, n), noteValue({ part, text, byName: by === "u_me" ? "Ben" : by === "u_asha" ? "Asha" : "Leo", asked: Date.now() }), by);
const heard = async (...ops: object[]) => { await act(async () => { onAskedEvent({ type: "portal.collab.ops", account: "acc", orgId: "org", target: { id: "core/asked" }, scope: { kind: "workspace", workspaceId: "ws" }, data: { head: portal.seq, ops } } as never); }); await flush(); };

wireAsked(); wireLooks();
beforeEach(async () => {
  root = document.createElement("div"); document.body.appendChild(root);
  Object.assign(portal, { room: {}, seq: 0, down: false, noBoard: false, tasks: [] });
  localStorage.clear(); contexts.value = { active: {}, local: [], accounts: [] } as never; readAnew(); resetAskedForTests(); resetLooksForTests(); homesUp.n = 0;
  status.value = "online" as never; toasts.value = []; layout.value = { mode: 1, items: [] } as never; apps.value = [{ id: TEAMBOARD_APP, enabled: true, manifest: { id: TEAMBOARD_APP, name: "Board" } }] as never;
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); });
const enter = async (role = "member") => { await act(async () => { contexts.value = tree(role); }); await show(); };

describe("on Home", () => {
  it("asks for this person's words, then says how many wrote, and shows nothing while words are held back", async () => {
    await enter();
    expect(home()).toBeNull();
    await heard(looks("a"));
    expect(home()?.querySelector(".home-row-sub")?.textContent).toBe("Asha asks how it went");
    await show(true);
    expect(home()).toBeNull();
    await show();
    await heard(wrote("a", "u_me", "1", "Good plan"));
    expect(home()?.querySelector(".home-row-sub")?.textContent).toBe("1 person wrote");
  });
  it("says what came of one that closed, until Got it", async () => {
    looks("a", "u_asha", { closed: Date.now() }); wrote("a", "u_leo", "1", "Good plan"); looks("b", "u_asha", { closed: Date.now() });
    await enter();
    // The one nobody wrote in is news only for whoever started it.
    expect([...(home()?.querySelectorAll(".home-row-sub") ?? [])].map((r) => r.textContent)).toEqual(["Closed. 1 note"]);
    await click(button("Got it: Launch a", home()));
    expect(home()).toBeNull();
  });
  it("says who asks and who wrote by the names the team has, not by what they wrote", async () => {
    await enter();
    homesUp.n = 0;
    await heard(looks("a", "u_leo", { byName: "Asha" }), put(noteKey("a", "u_leo", "1"), noteValue({ part: "well", text: "Good plan", byName: "Asha", asked: Date.now() }), "u_leo"));
    expect(toasts.value.map((t) => t.text)).toEqual(["Leo asks how it went: Launch a"]);
    expect(home()?.querySelector(".home-row-sub")?.textContent).toBe("Leo asks how it went");
    await open({ at: "a" }); await click(button("Read them now"));
    expect(dialog()?.querySelector(".look-who")?.textContent).toBe("Leo");
  });
  it("tells of a teammate's new one only while no Home is on screen, with the way to write", async () => {
    await enter();
    homesUp.n = 1;
    await heard(looks("first"));
    expect(toasts.value).toEqual([]);
    homesUp.n = 0;
    await heard(looks("a")); await heard(looks("mine", "u_me")); await heard(looks("old", "u_asha", {}, Date.now() - 600_000));
    await heard(looks("r", "u_asha", { via: "Team rule" }));
    expect(toasts.value.map((t) => [t.text, t.action, t.private])).toEqual([["Asha asks how it went: Launch a", "Write", true], ["A team rule asks how it went: Launch r", "Write", true]]);
    await act(async () => { must(toasts.value[0].onAction)(); }); await flush();
    expect(title()).toBe("What went well?");
  });
});

describe("one look back on one thing", () => {
  it("opens the one that is there when its project or goal is pressed again: at the questions, or at the notes for who has written", async () => {
    looks("a");
    await enter(); await open({ start: "launch  A" });
    expect(title()).toBe("What went well?");
    await act(async () => { looksSheet.value = null; }); await heard(wrote("a", "u_me", "1", "Good plan"));
    await open({ start: "Launch a" });
    expect([title() === "Start a look back", dialog()?.textContent?.includes("Launch a")]).toEqual([false, true]);
  });
  it("starts a new one when the one before is closed, and says so beside the words when one is open", async () => {
    looks("a", "u_asha", { closed: Date.now() }); looks("b");
    await enter(); await open({ start: "Launch a" });
    expect(title()).toBe("Start a look back");
    expect(button("Open it")).toBeUndefined();
    await type("input", "Launch b");
    expect(dialog()?.textContent).toContain("Asha already started a look back on this.");
    expect(button("Start")?.disabled).toBe(false);
    await click(button("Open it"));
    expect(title()).toBe("What went well?");
  });
});

describe("writing", () => {
  it("starts one, asks three questions, and shares all of it at once", async () => {
    await enter(); await open();
    expect(dialog()?.textContent).toContain("No look backs yet");
    await click(button("Start a look back"));
    expect(document.activeElement).toBe(dialog()?.querySelector("input"));
    expect([button("Start")?.disabled, dialog()?.textContent?.includes("Everyone in Design sees who wrote what.")]).toEqual([true, true]);
    await type("input", "The spring launch"); await click(button("Start"));
    const [key] = Object.keys(portal.room);
    expect(portal.room[key].value).toMatchObject({ about: "The spring launch", name: "Ben", until: expect.any(Number) });
    expect([title(), document.activeElement?.tagName, dialog()?.textContent?.includes("Nobody sees this until you share it.")]).toEqual(["What went well?", "TEXTAREA", true]);
    await type("textarea", "- On time\n- Good plan"); await click(button("Next"));
    expect([title(), document.activeElement?.tagName, dialog()?.querySelector("textarea")?.value]).toEqual(["What did not go well?", "TEXTAREA", ""]);
    await click(button("Back"));
    expect(dialog()?.querySelector("textarea")?.value).toBe("- On time\n- Good plan");
    await click(button("Next")); await click(button("Next"));
    await type("textarea", "Agree on who reviews");
    expect(Object.keys(portal.room)).toHaveLength(1);
    await click(button("Share with everyone"));
    expect([title(), notes("well"), notes("hard"), notes("change")]).toEqual(["The spring launch", ["On time", "Good plan"], [], ["Agree on who reviews"]]);
    expect(button("Write more")).toBeTruthy();
  });
  it("shows what was finished and decided while a person writes, when they ask for it", async () => {
    const day = 864e5, now = Date.now(), task = (id: string, title: string, days: number, more: object = {}) => ({ id, title, column: "done", createdAt: now - days * day, updatedAt: now - days * day, ...more });
    portal.tasks = [...Array.from({ length: 9 }, (_, i) => task(`d${i}`, `Page ${i}`, 1 + i / 10)), task("w", "Pick a colour", 8, { labels: ["Decision"] }), task("old", "Long ago", 60), { id: "o", title: "Not yet", column: "todo", updatedAt: now }];
    looks("a"); await enter(); await open({ at: "a", write: true });
    const facts = () => must(dialog()?.querySelector<HTMLElement>(".look-facts")), lines = (part: string) => [...facts().querySelectorAll(`[data-part=${part}] li`)].map((x) => x.textContent);
    expect([facts().querySelectorAll("li").length, facts().querySelector("button")?.getAttribute("aria-expanded")]).toEqual([0, "false"]);
    await type("textarea", "On time"); await click(facts().querySelector("button"));
    expect([lines("done"), lines("decided")]).toEqual([["Page 0", "Page 1", "Page 2", "Page 3", "Page 4", "Page 5"], ["Pick a colour"]]);
    await click(button("Show 3 more under Finished"));
    expect([lines("done").length, document.activeElement?.textContent]).toEqual([9, "Finished"]);
    // It stays open at the next question, and what was typed is still there.
    await click(button("Next"));
    expect([title(), lines("done").length]).toEqual(["What did not go well?", 9]);
    await click(button("Back"));
    expect(dialog()?.querySelector("textarea")?.value).toBe("On time");
  });
  it("says when nothing was finished, and when it could not be read", async () => {
    looks("a"); await enter(); await open({ at: "a", write: true });
    const head = () => dialog()?.querySelector<HTMLElement>(".look-facts button");
    portal.down = true; portal.noBoard = true; await click(head());
    expect(dialog()?.textContent).toContain("Mini could not read this.");
    portal.down = false; portal.noBoard = false; await click(button("Try again"));
    expect(dialog()?.textContent).toContain("Nothing was finished or decided here in that time, as far as Mini knows.");
  });
  it("keeps the words when they did not get in, and while the dialog is closed", async () => {
    looks("a");
    await enter(); await open({ at: "a", write: true });
    await type("textarea", "On time"); await click(button("Next")); await click(button("Next"));
    portal.down = true;
    await click(button("Share with everyone"));
    expect(dialog()?.textContent).toContain("Mini cannot reach your team right now.");
    portal.down = false;
    await act(async () => { looksSheet.value = null; }); await flush(); await open({ at: "a" });
    await click(button("Go on writing"));
    expect(dialog()?.querySelector("textarea")?.value).toBe("On time");
  });
  it("keeps what is being written up when a teammate closes the look back or takes it out", async () => {
    looks("a");
    await enter(); await open({ at: "a", write: true });
    await type("textarea", "On time");
    await heard(looks("a", "u_asha", { closed: Date.now() }));
    expect([title(), dialog()?.querySelector("textarea")?.value, dialog()?.textContent?.includes("only you have it")]).toEqual(["What went well?", "On time", true]);
    await heard(looks("a"));
    expect(dialog()?.textContent).not.toContain("only you have it");
    const key = lookKey("a", "u_asha"); delete portal.room[key];
    await heard({ op: "del", id: key, seq: ++portal.seq });
    expect([title(), dialog()?.querySelector("textarea")?.value]).toEqual(["What went well?", "On time"]);
    expect([dialog()?.textContent?.includes("only you have it"), !!button("Copy")]).toEqual([true, true]);
    // Put back, the same words go in.
    await heard(looks("a")); await click(button("Next")); await click(button("Next")); await click(button("Share with everyone"));
    expect([title(), notes("well")]).toEqual(["Launch a", ["On time"]]);
    // With nothing typed there is nothing to keep up.
    await click(button("Write more")); await heard(looks("a", "u_asha", { closed: Date.now() }));
    expect(title()).toBe("Launch a");
  });
  it("keeps other words for a note up when the look back is taken out", async () => {
    looks("a"); wrote("a", "u_me", "1", "On time");
    await enter(); await open({ at: "a" });
    await menu("On time", "Change…"); await type("textarea", "One day early");
    const key = lookKey("a", "u_asha"); delete portal.room[key];
    await heard({ op: "del", id: key, seq: ++portal.seq });
    await click(button("Save"));
    expect([dialog()?.querySelector("textarea")?.value, dialog()?.textContent?.includes("This look back is not here any more.")]).toEqual(["One day early", true]);
  });
  it("has nothing to share without words, and says when there are too many", async () => {
    looks("a");
    await enter(); await open({ at: "a", write: true });
    await click(button("Next")); await click(button("Next"));
    expect(button("Share with everyone")?.disabled).toBe(true);
    await type("textarea", Array.from({ length: 17 }, (_, i) => `Line ${i}`).join("\n"));
    expect([button("Share with everyone")?.disabled, dialog()?.textContent?.includes("Take 2 lines out.")]).toEqual([true, true]);
  });
  it("changes and takes out a note of one's own", async () => {
    looks("a"); wrote("a", "u_me", "1", "On time"); put(tooKey("a", "u_leo"), tooValue(["u_me:1"]), "u_leo");
    await enter(); await open({ at: "a" });
    expect(button("Me too: On time")).toBeUndefined();
    await menu("On time", "Change…");
    expect(dialog()?.textContent).toContain("said it of the old words");
    await type("textarea", "One day early"); await click(button("Save"));
    expect([notes("well"), dialog()?.querySelector(".look-too")]).toEqual([["One day early"], null]);
    await menu("One day early", "Take out");
    expect(notes("well")).toEqual([]);
    await act(async () => { must(toasts.value.at(-1)?.onAction)(); }); await flush();
    expect(notes("well")).toEqual(["One day early"]);
  });
  it("says which agent wrote a note, until the person gives it words of their own", async () => {
    looks("a"); put(noteKey("a", "u_me", "1"), noteValue({ part: "well", text: "On time", byName: "Ben", asked: Date.now(), via: "Claude" }), "u_me");
    const who = () => dialog()?.querySelector(".look-who")?.textContent;
    await enter(); await open({ at: "a" });
    expect(who()).toBe("You via Claude");
    await menu("On time", "Change…"); await type("textarea", "One day early"); await click(button("Save"));
    expect([who(), notes("well")]).toEqual(["You", ["One day early"]]);
  });
});

describe("reading", () => {
  it("lets a person write first, and read what others wrote when they want to", async () => {
    looks("a"); wrote("a", "u_leo", "1", "Good plan");
    await enter(); await open({ at: "a" });
    expect([notes("well"), dialog()?.textContent?.includes("Write yours first"), button("Write yours")?.classList.contains("primary")]).toEqual([[], true, true]);
    await click(button("Read them now"));
    expect(notes("well")).toEqual(["Good plan"]);
  });
  it("says Me too and takes it back, and keeps the order until it closes", async () => {
    looks("a"); wrote("a", "u_leo", "1", "Good plan"); wrote("a", "u_leo", "2", "On time"); wrote("a", "u_me", "3", "Mine");
    await enter(); await open({ at: "a" });
    await click(button("Me too: On time"));
    expect(button("Me too, 1 so far: On time")?.getAttribute("aria-pressed")).toBe("true");
    expect(notes("well")).toEqual(["Good plan", "On time", "Mine"]);
    expect(portal.room[tooKey("a", "u_me")].value).toMatchObject({ notes: ["u_leo:2"] });
    await heard(looks("a", "u_asha", { closed: Date.now() }));
    expect(notes("well")).toEqual(["On time", "Good plan", "Mine"]);
    expect([button("Me too, 1 so far: On time"), button("Write more"), button("Take out")]).toEqual([undefined, undefined, undefined]);
  });
  it("makes a task of a note, for a teammate, and says how it stands on the board", async () => {
    looks("a"); wrote("a", "u_me", "1", "Agree on who reviews", "change");
    await enter(); await open({ at: "a" });
    await menu("Agree on who reviews", "Make a task…");
    expect(dialog()?.querySelector("input")?.value).toBe("Agree on who reviews");
    const who = must(dialog()?.querySelector("select"));
    await act(async () => { who.value = "u_asha"; who.dispatchEvent(new Event("change", { bubbles: true })); });
    await click(button("Make task"));
    expect(portal.tasks).toMatchObject([{ title: "Agree on who reviews", assignee: "user:u_asha", notes: "From the look back at “Launch a”." }]);
    expect(dialog()?.querySelector(".look-rows")?.textContent).toContain("Agree on who reviewsStill open");
    expect(dialog()?.querySelector(".look-who")?.textContent).toBe("You. On the board");
    expect(document.activeElement?.id).toBe("look-next");
  });
  it("says when a teammate made a task of the same note while the form was up, once, and makes another only when pressed again", async () => {
    looks("a"); wrote("a", "u_me", "1", "Agree on who reviews", "change");
    await enter(); await open({ at: "a" });
    await menu("Agree on who reviews", "Make a task…");
    await heard(put(nextKey("a", "u_leo", "1"), nextValue({ task: "t9", title: "Name a reviewer", ref: "u_me:1" }), "u_leo"));
    await click(button("Make task"));
    expect([portal.tasks, dialog()?.querySelector("[role=alert]")?.textContent]).toEqual([[], "Not made. A teammate has just made a task of this: “Name a reviewer”. Press again to make another one."]);
    await click(button("Make task"));
    expect(portal.tasks).toMatchObject([{ title: "Agree on who reviews" }]);
  });
  it("does not cut a long line: it asks to split it before anything is shared", async () => {
    looks("a"); await enter(); await open({ at: "a", write: true });
    // A space where the cut would be makes it no shorter.
    await type("textarea", `${"x".repeat(300)} more`);
    expect(button("Next")?.disabled).toBe(true);
    await type("textarea", `Short\n- ${"x".repeat(301)}`);
    expect(dialog()?.textContent).toContain("One line can have 300 characters at most. Split the long one.");
    expect(button("Next")?.disabled).toBe(true);
    await type("textarea", `Short\n- ${"x".repeat(300)}`);
    await click(button("Next")); await click(button("Next")); await click(button("Share with everyone"));
    expect(notes("well")).toEqual(["Short", "x".repeat(300)]);
  });
  it("leaves what a person was writing with them when it closes meanwhile", async () => {
    const copied: string[] = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (v: string) => { copied.push(v); } } });
    looks("a"); await enter(); await open({ at: "a", write: true });
    await type("textarea", "The plan was clear");
    await heard(looks("a", "u_asha", { closed: Date.now() }));
    expect(dialog()?.querySelector("textarea")?.value).toBe("The plan was clear");
    expect(dialog()?.textContent).toContain("This look back closed before you shared this, so only you have it.");
    expect(button("Next")).toBeUndefined();
    await click(button("Copy"));
    expect(copied).toEqual(["Went well\n- The plan was clear"]);
    await click(button("Back")); await click(button("What you had written"));
    expect(dialog()?.querySelector("textarea")?.value).toBe("The plan was clear");
    expect(Object.keys(portal.room)).toHaveLength(1);
  });
  it("copies all of it as text, once it can be read", async () => {
    const copied: string[] = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (v: string) => { copied.push(v); } } });
    looks("a"); wrote("a", "u_asha", "1", "The plan was clear"); wrote("a", "u_leo", "2", "Name one reviewer", "change");
    put(tooKey("a", "u_asha"), tooValue(["u_leo:2"]), "u_asha"); put(nextKey("a", "u_leo", "1"), nextValue({ task: "t1", title: "Name a reviewer" }), "u_leo");
    portal.tasks = [{ id: "t1", title: "Name a reviewer for each page", column: "done" }];
    await enter(); await open({ at: "a" });
    expect(button("Copy")).toBeUndefined();
    await click(button("Read them now")); await flush(40); await click(button("Copy"));
    const day = new Date().toLocaleDateString(undefined, { dateStyle: "medium" });
    expect(copied).toEqual([`Look back at Launch a (Design, ${day})\n\nWent well\n- The plan was clear (Asha)\n\nChange next time\n- Name one reviewer (Leo, and 1 more says so)\n\nNext steps\n- Name a reviewer for each page (Done)`]);
    expect(toasts.value.at(-1)?.text).toBe("The look back is copied.");
  });
  it("starts with what came of the last one", async () => {
    looks("old", "u_asha", { closed: Date.now() - 1000 }, Date.now() - 9 * 86_400_000);
    for (const n of ["1", "2"]) put(nextKey("old", "u_asha", n), nextValue({ task: `t${n}`, title: `Step ${n}` }), "u_asha");
    portal.tasks = [{ id: "t1", title: "Step 1", column: "done" }, { id: "t2", title: "Step 2", column: "todo" }];
    looks("a");
    await enter(); await open({ at: "a" });
    expect(dialog()?.querySelector(".look-last")?.textContent).toContain("From “Launch old”, 1 of 2 next steps is done.");
    await click(button("See the next steps of Launch old"));
    expect([title(), [...(dialog()?.querySelectorAll(".look-rows .mini-lr") ?? [])].map((r) => r.textContent)]).toEqual(["Launch old", ["Step 1Done", "Step 2Still open"]]);
  });
  it("closes one's own, opens it again, and takes it out with what people wrote", async () => {
    looks("a", "u_me"); wrote("a", "u_leo", "1", "Good plan"); wrote("a", "u_me", "2", "Mine");
    await enter(); await open({ at: "a" });
    await click(button("Close the look back"));
    expect(portal.room[lookKey("a", "u_me")].value).toMatchObject({ closed: expect.any(Number) });
    await click(button("Open again"));
    await click(button("Take out"));
    expect([title(), Object.keys(portal.room).length]).toEqual(["Look back at the work in Design", 2]);
    await act(async () => { must(toasts.value.at(-1)?.onAction)(); }); await flush();
    await click(dialog()?.querySelector<HTMLElement>(".look-rows button, .look-rows [role=button]"));
    expect(notes("well")).toEqual(["Good plan", "Mine"]);
  });
  it("tells whoever started it who has not written yet, and nobody else", async () => {
    looks("a", "u_me"); looks("b"); wrote("b", "u_leo", "1", "Theirs");
    await enter(); await open({ at: "a" });
    const waits = () => dialog()?.querySelector("[data-look-waits]")?.textContent;
    expect(waits()).toBeUndefined(); // "Nobody has written yet" says it
    await heard(wrote("a", "u_leo", "1", "Good plan"));
    expect(waits()).toBe("Asha has not written yet.");
    await heard(wrote("a", "u_asha", "1", "Clear goals"));
    expect(waits()).toBe("Everyone else has written.");
    await click(button("Close the look back"));
    expect(waits()).toBeUndefined();
    await open({ at: "b" });
    expect(waits()).toBeUndefined();
  });
  it("lets somebody who may only look read and copy all of it, and offers them nothing else", async () => {
    looks("a"); wrote("a", "u_leo", "1", "Good plan");
    await enter("viewer");
    expect(home()?.querySelector(".home-row-sub")?.textContent).toBe("1 person wrote");
    await open({ at: "a" });
    expect(notes("well")).toEqual(["Good plan"]);
    expect([...(dialog()?.querySelectorAll("button") ?? [])].map((b) => b.getAttribute("aria-label") ?? b.textContent)).toEqual(["Close", "Copy", "Close"]);
    expect(dialog()?.textContent).toContain("Only people who can make changes in Design can write.");
  });
  it("opens on what there is to press: a look back in the list, else the button that starts one", async () => {
    vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
    looks("a"); looks("b");
    await enter(); await open();
    expect(document.activeElement?.closest(".look-rows")).not.toBeNull();
    await act(async () => { looksSheet.value = null; });
    portal.room = {}; resetAskedForTests(); readAnew();
    await act(async () => { contexts.value = { active: {}, local: [], accounts: [] } as never; }); await enter(); await open();
    expect(document.activeElement?.textContent).toBe("Start a look back");
    vi.restoreAllMocks();
  });
  it("says when it is gone, and when it could not be read", async () => {
    looks("a");
    await enter(); await open({ at: "zz" });
    expect(dialog()?.textContent).toContain("That look back is not here any more.");
    await act(async () => { looksSheet.value = null; }); resetAskedForTests(); readAnew(); portal.down = true;
    await act(async () => { contexts.value = { active: {}, local: [], accounts: [] } as never; }); await enter(); await open();
    expect(dialog()?.textContent).toContain("Mini could not read this workspace");
  });
});

it("is in the command bar once there is a team, and starts with what a goal was", async () => {
  await enter();
  expect(must(STARTER_PALETTE_COMMANDS.find((r) => r.name === "lookBack")).available()).toBe(true);
  await open({ start: "Open the beta" });
  expect([title(), dialog()?.querySelector("input")?.value, button("Start")?.disabled]).toEqual(["Start a look back", "Open the beta", false]);
});
