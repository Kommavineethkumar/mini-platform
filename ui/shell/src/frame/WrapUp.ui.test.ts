// @vitest-environment happy-dom
// Wrapping up a project, in the shell against a small stand-in for the Portal: what the dialog counts and offers, what a press does and
// what it says when some of it did not go, and what Home says of a finished project. state/wrapUp.e2e.test.ts does it on the real Portal.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, connection, contexts, layout, paletteOpen, toasts } from "../state/store";
import { openWrap, resetWrapForTests, wrapCame, wrapSheet } from "../state/wrapUpStore";
import { paletteCommands, runCommand } from "./commands";
import { FinishedCard, ReadyCard } from "./FinishedCard";
import { WrapUpDialog } from "./WrapUpDialog";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not there"); return v; };
type Task = { id: string; title: string; column: string; due: string | null; assignee: string | null; notes: string; updatedAt: number };
const portal = vi.hoisted(() => ({ calls: [] as [string, string, Record<string, unknown> | undefined][], status: "active", said: null as object | null, tasks: [] as unknown[], more: [] as unknown[], refuse: "" , made: 0 }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const no = (status: number, message: string) => new m.HostError(status, { code: status === 409 ? "conflict" : status === 403 ? "forbidden" : "upstream_error", message } as never);
  const api = async (_a: string, method: string, path: string, body?: Record<string, unknown>) => {
    await Promise.resolve();
    const tasks = portal.tasks as Task[], here = path.split("?")[0];
    if (portal.refuse === "all") throw no(502, "down");
    if (method !== "GET") portal.calls.push([method, here, body]);
    if (portal.refuse && `${method} ${here}`.startsWith(portal.refuse)) throw no(portal.refuse.includes("/updates") ? 502 : portal.refuse.startsWith("PATCH tasks") ? 409 : 403, "no");
    if (method === "PATCH" && here === "projects/p") { portal.status = String(body?.status); return {}; }
    if (here === "projects/p/updates") { portal.said = { id: "u1", title: body?.title, body: body?.body, author: { name: "Asha" }, createdAt: Date.now() }; return { update: { id: "u1" } }; }
    if (method === "DELETE") { if (here.startsWith("project-updates")) portal.said = null; return {}; }
    if (method === "POST") return { task: { id: `new${++portal.made}`, updatedAt: 1 } };
    if (method === "PATCH") { const t = must(tasks.find((x) => here === `tasks/${x.id}`)); Object.assign(t, { assignee: body?.assignee, notes: body?.notes }); return { task: t }; }
    if (here === "projects/p/summary") { const done = tasks.filter((t) => t.column === "done").length; return { summary: { project: { id: "p", status: portal.status, createdAt: 5 }, tasks: { done, open: tasks.length - done }, milestones: { open: 0, closed: 0 }, latestUpdate: portal.said } }; }
    if (here === "projects/p/board") return { board: { id: "b", columns: [{ id: "todo" }, { id: "done" }] }, tasks: structuredClone(tasks) };
    if (here === "projects/p/members") return { members: [{ userId: "u_me", name: "Asha", role: "manager" }, { userId: "u_ben", name: "Ben", role: "member" }] };
    if (here === "workspaces/ws/projects") return { projects: [{ id: "p", status: portal.status }, { id: "old", status: "completed" }] };
    if (here.startsWith("tasks/new")) return { task: { updatedAt: 1, commentCount: 0 } };
    return {};
  };
  return { ...m, api: { ...m.api, portal: api } };
});

let root: HTMLElement;
const flush = (ms = 5) => act(async () => { await new Promise((r) => setTimeout(r, ms)); for (let i = 0; i < 40; i++) await Promise.resolve(); });
const dialog = () => document.querySelector<HTMLElement>("[role=dialog]");
const named = (name: string, from: ParentNode | null = dialog()) => [...must(from).querySelectorAll("button")].find((b) => b.textContent === name || b.getAttribute("aria-label") === name);
const click = async (el: HTMLElement | null | undefined) => { await act(async () => { must(el).click(); }); await flush(20); };
const boxes = () => [...must(dialog()).querySelectorAll<HTMLInputElement>("fieldset input[type=checkbox]")];
const area = () => must(dialog()?.querySelector("textarea"));
const type = (v: string) => act(async () => { const t = area(); t.value = v; t.dispatchEvent(new Event("input", { bubbles: true })); });
const choose = async (v: string) => { await act(async () => { const s = must(dialog()?.querySelector("select")); s.value = v; s.dispatchEvent(new Event("change", { bubbles: true })); }); await flush(); };
const tree = (role = "manager") => ({
  active: { account: "acc", org: "org", workspace: "acc/ws", project: "acc/p" }, local: [{ id: "local:me", name: "Mine" }],
  accounts: [{ id: "acc", status: "online", user: { id: "u_me", name: "Asha" }, orgs: [{ id: "org", name: "Acme", role: "member", workspaces: [{ id: "acc/ws", name: "Design", role: "member", projects: [
    { id: "acc/p", name: "Atlas", role }, { id: "acc/next", name: "Beta", role: "member" }, { id: "acc/old", name: "Old", role: "member" }] }] }] }],
}) as never;
const show = async (quiet = false) => { await act(async () => { render(h("div", {}, h(FinishedCard, { quiet }), h(ReadyCard, { quiet }), h(WrapUpDialog, {})), root); }); await flush(); };
const open = async () => { await show(); await act(async () => { openWrap(); }); await flush(20); };
const task = (id: string, title: string, column = "todo", assignee: string | null = null, due: string | null = null): Task => ({ id, title, column, due, assignee, notes: "", updatedAt: 1 });
const done = (n: number) => Array.from({ length: n }, (_, i) => task(`d${i}`, `Done ${i}`, "done"));
const sent = () => portal.calls.map(([m, p]) => `${m} ${p}`);

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  localStorage.clear(); resetWrapForTests();
  Object.assign(portal, { calls: [], status: "active", said: null, refuse: "", made: 0, tasks: [...done(4), task("t1", "Write the plan", "todo", "user:u_ben"), task("t2", "Find a venue", "todo", null, "2027-01-04")] });
  connection.value = "online"; toasts.value = []; layout.value = { mode: 1, items: [] } as never; paletteOpen.value = false; apps.value = []; contexts.value = tree();
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); });

describe("the dialog", () => {
  it("counts, names what is open, and offers the places that are still going on", async () => {
    await open();
    const d = must(dialog());
    expect(d.textContent).toContain("Wrap up Atlas");
    expect(d.textContent).toContain("4 tasks finished, 2 still open.");
    expect([...d.querySelectorAll(".wrap-open li")].map((l) => l.textContent)).toEqual([expect.stringMatching(/^Find a venueNobody has this, due /), "Write the planBen"]);
    expect([...must(d.querySelector("select")).options].map((o) => o.textContent)).toEqual(["Nowhere: it stays here", "Design (the workspace)", "Beta"]);
    expect(area().value).toMatch(/^4 tasks finished/);
    expect(portal.calls).toEqual([]);
  });
  it("marks it completed, posts the words, moves what is chosen, and Undo opens it again", async () => {
    await open();
    await choose("projects/next");
    expect(boxes().map((b) => b.checked)).toEqual([true, true]);
    await click(boxes()[0]);
    await type("We made it.");
    await click(named("Mark it completed"));
    expect(sent()).toEqual(["PATCH projects/p", "POST projects/p/updates", "POST projects/next/tasks", "PATCH tasks/t1"]);
    expect(portal.calls[1][2]).toEqual({ title: "Atlas is finished", body: "We made it.", health: "on_track", syncProjectHealth: false });
    expect(portal.calls[2][2]).toMatchObject({ title: "Write the plan", assignee: "user:u_ben" });
    expect([wrapSheet.value, toasts.value.at(-1)?.text]).toEqual([null, "Atlas is completed. 1 task goes on in Beta"]);
    const card = must(root.querySelector(".finished-place"));
    expect(card.textContent).toContain("Atlas is finished");
    expect(card.textContent).toContain("We made it.");
    await act(async () => { toasts.value.at(-1)?.onAction?.(); }); await flush(20);
    expect(portal.status).toBe("active");
    expect(sent().slice(4)).toEqual(["PATCH projects/p", "DELETE project-updates/u1", "PATCH tasks/t1", "DELETE tasks/new1"]);
    expect(toasts.value.at(-1)?.text).toBe("Atlas is open again");
    expect(root.querySelector(".finished-place")).toBeNull();
  });
  it("changes nothing when the Portal refuses, and keeps the words", async () => {
    await open(); await type("We made it."); portal.refuse = "PATCH projects/p";
    await click(named("Mark it completed"));
    expect(sent()).toEqual(["PATCH projects/p"]);
    expect(must(dialog()?.querySelector("[role=alert]")).textContent).toBeTruthy();
    expect(area().value).toBe("We made it.");
  });
  it("names what stayed, takes away the copy, and offers the rest again as it is now", async () => {
    await open(); await choose("projects/next"); portal.refuse = "PATCH tasks/t1";
    await click(named("Mark it completed"));
    expect(sent().filter((s) => s.startsWith("DELETE"))).toHaveLength(1);
    expect(must(dialog()).textContent).toContain("Atlas is finished");
    expect(must(dialog()?.querySelector("[role=alert]")).textContent).toContain("“Write the plan”");
    expect(named("Move 1 task") ?? named("Move 2 tasks")).toBeTruthy();
    expect(named("Mark it completed")).toBeUndefined();
  });
  it("keeps the words when only they did not go, and says why", async () => {
    await open(); await type("We made it."); portal.refuse = "POST projects/p/updates";
    await click(named("Mark it completed"));
    expect(must(dialog()?.querySelector("[role=alert]")).textContent).toContain("How it went is not posted");
    portal.refuse = "";
    expect(area().value).toBe("We made it.");
    await click(named("Post how it went"));
    expect([wrapSheet.value, toasts.value.at(-1)?.text]).toEqual([null, "How Atlas went is posted"]);
  });
  it("opens a finished project again", async () => {
    portal.status = "completed"; await open();
    expect(named("Close")).toBeTruthy();
    await click(named("Open it again"));
    expect([portal.status, wrapSheet.value]).toEqual(["active", null]);
  });
  it("says so when it cannot read the project, and tries again", async () => {
    portal.refuse = "all"; await open();
    expect(must(dialog()).textContent).toContain("Mini could not read this project");
    portal.refuse = "";
    await click(named("Try again"));
    expect(named("Mark it completed")).toBeTruthy();
  });
});

describe("Home", () => {
  it("tells everybody in it, holds the words back while others may look, and stays away after Got it", async () => {
    contexts.value = tree("viewer"); portal.status = "completed"; portal.said = { title: "Atlas is finished", body: `${"Long. ".repeat(60)}`, author: { name: "Cara" }, createdAt: Date.now() };
    await show(true);
    expect(root.querySelector(".finished-place")).toBeNull();
    await show();
    const card = must(root.querySelector<HTMLElement>(".finished-place"));
    expect(card.textContent).toContain("Cara");
    expect(named("Move what is still open…", card)).toBeUndefined();
    expect(card.querySelector("[data-cut]")).toBeTruthy();
    await click(named("Show all of it", card));
    expect(card.querySelector("[data-cut]")).toBeNull();
    await click(named("Got it: Atlas is finished", card));
    expect(root.querySelector(".finished-place")).toBeNull();
    resetWrapForTests(); await show();
    expect(root.querySelector(".finished-place")).toBeNull();
  });
  it("suggests it when nothing is open, and Not now holds until more is finished", async () => {
    portal.tasks = done(3);
    await show();
    expect(must(root.querySelector(".wrap-ready")).textContent).toContain("Nothing in Atlas is open any more");
    await click(named("Not now", root));
    expect(root.querySelector(".wrap-ready")).toBeNull();
    portal.tasks = done(4);
    const came = (projectId: string) => act(async () => { wrapCame({ type: "portal.event", account: "acc", action: "project.update", projectId } as never); });
    await came("q"); await flush();
    expect(root.querySelector(".wrap-ready")).toBeNull();
    await came("p"); await flush();
    await click(named("Wrap it up…", root));
    expect(must(dialog()).textContent).toContain("All 4 tasks are finished.");
  });
  it("is in the command bar for those who look after the project only", async () => {
    await show();
    const row = () => paletteCommands().find((c) => c.title === "Wrap up this project…" && (c as { available?: () => boolean }).available?.() !== false);
    expect(row()).toBeTruthy();
    await act(async () => { runCommand(must(row()).name); });
    expect(wrapSheet.value).not.toBeNull();
    contexts.value = tree("member");
    expect(row()).toBeUndefined();
  });
});
