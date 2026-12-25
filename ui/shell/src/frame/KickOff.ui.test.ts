// @vitest-environment happy-dom
// Kicking off a project, in the shell against a small stand-in for the Portal: what the dialog asks and writes, what happens when
// somebody was faster, and what Home says of it. state/kickOff.e2e.test.ts does it on the real Portal.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { KICK_ID, kickValue } from "../state/kickOff";
import { kickCame, kickSheet, openKick, resetKickForTests } from "../state/kickOffStore";
import { apps, connection, contexts, layout, paletteOpen, toasts } from "../state/store";
import { paletteCommands, runCommand } from "./commands";
import { KickOffCard, KickReadyCard } from "./KickOffCard";
import { KickOffDialog } from "./KickOffDialog";

const SCHEDULE = "dev.mini.schedule";
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not there"); return v; };
type Entry = { value: unknown; seq: number; by: string; at: number };
const portal = vi.hoisted(() => ({ calls: [] as string[], project: {} as Record<string, unknown>, members: [] as object[], rooms: {} as Record<string, Record<string, unknown>>, seq: 0, refuse: "" }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const down = () => new m.HostError(502, { code: "upstream_error", message: "down" } as never);
  const req = async (method: string, path: string, body?: { ops: { op: string; id: string; value?: unknown; ifSeq?: number }[] }) => {
    await Promise.resolve();
    const name = /\/([a-z-]+)(?:\/ops)?(?:\?|$)/.exec(path)?.[1] ?? "";
    portal.rooms[name] ??= {};
    const room = portal.rooms[name] as Record<string, Entry>;
    if (method === "GET") return { head: portal.seq, entries: structuredClone(room) };
    if (portal.refuse === name) throw down();
    const applied: object[] = [], rejected: object[] = [];
    (body?.ops ?? []).forEach((op, i) => {
      if (op.ifSeq !== undefined && op.ifSeq !== (room[op.id]?.seq ?? 0)) { rejected.push({ i, code: "conflict", seq: room[op.id]?.seq ?? 0 }); return; }
      portal.seq++; portal.calls.push(`${op.op} ${name}`);
      if (op.op === "set") room[op.id] = { value: op.value, seq: portal.seq, by: "u_me", at: Date.now() }; else delete room[op.id];
      applied.push({ i, seq: portal.seq });
    });
    return { applied, rejected };
  };
  const api = async (_a: string, method: string, path: string, body?: object) => {
    await Promise.resolve();
    if (method === "PATCH") { if (portal.refuse === "project") throw down(); if (portal.refuse === "since") throw new m.HostError(409, { code: "conflict", message: "Changed", detail: { reason: "field_conflict", field: "description", current: "Theirs" } } as never); portal.calls.push(`PATCH ${JSON.stringify(body)}`); Object.assign(portal.project, body); }
    if (path.endsWith("/members")) return { members: structuredClone(portal.members) };
    return path === "projects/p" ? { project: { ...portal.project } } : {};
  };
  return { ...m, req, api: { ...m.api, portal: api } };
});

let root: HTMLElement;
const flush = (ms = 5) => act(async () => { await new Promise((r) => setTimeout(r, ms)); for (let i = 0; i < 40; i++) await Promise.resolve(); });
const dialog = () => document.querySelector<HTMLElement>("[role=dialog]");
const button = (name: string, from: ParentNode | null = dialog()) => [...must(from).querySelectorAll("button")].find((b) => b.textContent === name || b.getAttribute("aria-label") === name);
const click = async (el: HTMLElement | null | undefined) => { await act(async () => { must(el).click(); }); await flush(15); };
const type = (sel: string, v: string) => act(async () => { const t = must(dialog()?.querySelector<HTMLInputElement>(sel)); t.value = v; t.dispatchEvent(new Event("input", { bubbles: true })); });
const times = () => [...must(dialog()).querySelectorAll<HTMLInputElement>("input[name=kick-time]")];
const tree = (role = "manager") => ({
  active: { account: "acc", org: "org", workspace: "acc/ws", project: "acc/p" }, local: [{ id: "local:me", name: "Mine" }],
  accounts: [{ id: "acc", status: "online", user: { id: "u_me", name: "Asha" }, orgs: [{ id: "org", name: "Acme", role: "member", workspaces: [{ id: "acc/ws", name: "Design", role: "member", projects: [{ id: "acc/p", name: "Atlas", role }] }] }] }],
}) as never;
const show = async (quiet = false) => { await act(async () => { render(h("div", {}, h(KickOffCard, { quiet }), h(KickReadyCard, { quiet }), h(KickOffDialog, {})), root); }); await flush(); };
const again = async () => { await act(async () => { render(null, root); }); resetKickForTests(); await show(); };
const open = async () => { await show(); await act(async () => { openKick(); }); await flush(20); };
const card = () => root.querySelector<HTMLElement>(".kicked-off"), offer = () => root.querySelector<HTMLElement>(".kick-ready");
const said = (o: object = {}, by = "u_ben") => { portal.rooms.starters ??= {}; portal.rooms.starters[KICK_ID] = { value: kickValue({ byName: "Ben", aim: "Ship the new site", due: null, event: null, ...o }), seq: ++portal.seq, by, at: Date.now() }; };
const undo = async () => { await act(async () => { toasts.value.at(-1)?.onAction?.(); }); await flush(15); };

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  localStorage.clear(); resetKickForTests();
  Object.assign(portal, { calls: [], project: { id: "p", description: "", targetDate: null, status: "active", createdAt: Date.now() - 1000 }, members: [["u_me", "Asha", "manager"], ["u_ben", "Ben", "member"], ["u_cal", "Cal", "viewer"]].map(([userId, name, role]) => ({ userId, name, role })), rooms: {}, seq: 0, refuse: "" });
  connection.value = "online"; toasts.value = []; layout.value = { mode: 1, items: [] } as never; paletteOpen.value = false; contexts.value = tree();
  apps.value = [{ id: SCHEDULE, enabled: true, scope: { kind: "local" }, manifest: { id: SCHEDULE, name: "Schedule", views: [{ id: "main", title: "Main", slots: ["pane"] }] } }] as never;
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); });

describe("the dialog", () => {
  it("says what it is for, by when, and invites everybody, and Undo takes all of it back", async () => {
    await open();
    expect(must(dialog()).textContent).toContain("A first meeting with Ben and Cal");
    expect([button("Kick it off")?.disabled, times().at(-1)?.checked]).toEqual([true, true]);
    await type("textarea", "  A new site, for people who are lost on the old one "); await type("input[type=date]", "2099-02-01");
    await click(times()[0]); await click(button("Kick it off and invite everyone"));
    const event = must(Object.values(portal.rooms.schedule)[0] as Entry).value;
    expect([dialog(), portal.project.description, portal.project.targetDate]).toEqual([null, "A new site, for people who are lost on the old one", "2099-02-01"]);
    expect(event).toMatchObject({ title: "Kick-off: Atlas", attendees: [{ id: "u_ben" }, { id: "u_cal" }], notes: "A new site, for people who are lost on the old one" });
    expect(toasts.value.at(-1)?.text).toBe("Atlas is kicked off. Everyone in it finds that on Home");
    // Whoever said it is not told.
    expect(card()).toBeNull();
    await undo();
    expect([portal.project.description, portal.project.targetDate, Object.keys(portal.rooms.schedule), KICK_ID in portal.rooms.starters, toasts.value.at(-1)?.text]).toEqual(["", null, [], false, "Taken back"]);
  });
  it("starts from what the project says, and changes only what was changed", async () => {
    Object.assign(portal.project, { description: "The new site", targetDate: "2020-01-01" });
    await open();
    expect([dialog()?.querySelector("textarea")?.value, dialog()?.querySelector<HTMLInputElement>("input[type=date]")?.value, button("Kick it off")?.disabled]).toEqual(["The new site", "2020-01-01", false]);
    await type("input[type=date]", "2020-02-01"); expect([button("Kick it off")?.disabled, dialog()?.textContent?.includes("Choose a day from today on")]).toEqual([true, true]);
    await type("input[type=date]", "2099-02-01"); await click(button("Kick it off"));
    expect(portal.calls).toEqual(['PATCH {"targetDate":"2099-02-01","base":{"targetDate":"2020-01-01"}}', "set starters"]);
  });
  it("leaves nothing behind when a part fails, and keeps what was typed", async () => {
    await open();
    await type("textarea", "Ship it"); await click(times()[0]); portal.refuse = "starters"; await click(button("Kick it off and invite everyone"));
    expect([portal.project.description, Object.keys(portal.rooms.schedule), dialog()?.querySelector("textarea")?.value]).toEqual(["", [], "Ship it"]);
    expect(dialog()?.querySelector("[role=alert]")?.textContent).toMatch(/cannot reach|lost the connection/);
  });
  it("does not write over what a teammate said meanwhile", async () => {
    await open(); await type("textarea", "Mine"); portal.project.description = "Theirs"; await click(button("Kick it off"));
    expect([portal.project.description, portal.calls, dialog()?.querySelector("textarea")?.value]).toEqual(["Theirs", [], "Mine"]);
    expect(dialog()?.querySelector("[role=alert]")?.textContent).toContain("A teammate changed what this project is for");
  });
  it("says so when the Portal finds that a teammate said something in the same moment", async () => {
    await open(); await type("textarea", "Mine"); portal.refuse = "since"; await click(button("Kick it off"));
    expect([portal.calls, dialog()?.querySelector("textarea")?.value]).toEqual([[], "Mine"]);
    expect(dialog()?.querySelector("[role=alert]")?.textContent).toContain("A teammate changed what this project is for");
  });
  it("leaves the meeting to Schedule in a large project, and out where Schedule is off", async () => {
    portal.members = Array.from({ length: 30 }, (_, i) => ({ userId: i ? `u${i}` : "u_me", name: `P${i}`, role: "member" }));
    await open();
    expect([times().length, dialog()?.textContent?.includes("With 30 people in it, set the first meeting in Schedule")]).toEqual([0, true]);
    apps.value = []; await act(async () => { kickSheet.value = null; }); await open();
    expect([times().length, dialog()?.textContent?.includes("Schedule")]).toEqual([0, false]);
  });
  it("is in the command bar for those who look after the project", () => {
    const row = () => paletteCommands().some((c) => c.title === "Kick off this project…" && (c.available?.() ?? true));
    expect(row()).toBe(true);
    runCommand("kickOff"); expect(kickSheet.value?.label.project).toBe("Atlas");
    contexts.value = tree("member"); expect(row()).toBe(false);
  });
});

describe("Home", () => {
  it("says that it started, when everybody meets and by when, until Got it", async () => {
    const start = Date.now() + 864e5; portal.rooms.schedule = { e1: { value: { title: "Kick-off: Atlas", start, end: start + 18e5 }, seq: 1, by: "u_ben", at: 1 } };
    said({ due: "2099-02-01", event: "e1" }); contexts.value = tree("member");
    await show();
    expect(card()?.textContent).toMatch(/^Atlas has startedBen kicked it off just now\.Ship the new siteFirst meetingTomorrow at .*Done by.*February.*Open the meetingGot it$/);
    // Moved, or taken out of Schedule: it says what is there now.
    portal.rooms.schedule = {}; await act(async () => { kickCame({ type: "portal.collab.ops", account: "acc", orgId: "org", target: { id: `${SCHEDULE}/schedule` }, scope: { kind: "project", projectId: "p" } } as never); }); await flush();
    expect(card()?.textContent).not.toContain("First meeting");
    await click(button("Got it: Atlas has started", root)); expect(card()).toBeNull();
    await again(); expect(card()).toBeNull();
    // Said again: news again.
    await new Promise((r) => setTimeout(r, 5)); said({ aim: "And the app" }); await again(); expect(card()?.textContent).toContain("And the app");
    await show(true); expect(card()).toBeNull();
  });
  it("offers it to those who look after a new project that says nothing, once others are in it", async () => {
    await show(); expect(offer()?.textContent).toContain("Nothing says what Atlas is for yet");
    await click(button("Kick it off…", offer())); await flush(20); expect(dialog()?.textContent).toContain("Kick off Atlas");
    await act(async () => { kickSheet.value = null; });
    await click(button("Not now", offer())); await again(); expect(offer()).toBeNull();
    localStorage.clear(); portal.members = portal.members.slice(0, 1); await again(); expect(offer()).toBeNull();
    contexts.value = tree("member"); portal.members = [{ userId: "u_me", name: "Asha" }, { userId: "u_ben", name: "Ben" }]; await again(); expect(offer()).toBeNull();
  });
});
