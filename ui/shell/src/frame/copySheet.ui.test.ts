// @vitest-environment happy-dom
// Copy to another workspace, the shell's side (state/boardCopy.ts, frame/copyFrames.ts, frame/CopySheet.tsx): who is heard, what the app is
// told, what the sheet offers, and that only the press in it copies.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { COPY_ACTION } from "@mini/types/boardCopy";
import { api, HostError } from "../api/client";
import { presenting } from "../state/audience";
import type { AppMessage } from "../state/bridgeMsg";
import { canCopyAway, closeCopySheet, copySheet, KEPT_IN, mayLeave, RULES_UNREAD } from "../state/boardCopy";
import { resetOtherWorkspaceForTests } from "../state/otherWorkspace";
import * as store from "../state/store";
import type { FrameCtx } from "./bridge";
import { CopySheet } from "./CopySheet";

const b = vi.hoisted(() => ({ frames: [] as { appId: string; ready: boolean }[], sent: [] as { to: string; name: string; args: unknown }[], tap: undefined as undefined | ((ctx: unknown, msg: unknown) => void) }));
vi.mock("./bridge", async (o) => ({
  ...(await o<object>()), onFrameReady: vi.fn(),
  broadcast: (m: { name: string; args: unknown }, only: (c: { appId: string }) => boolean) => { for (const f of b.frames) if (only(f)) b.sent.push({ to: f.appId, name: m.name, args: m.args }); },
  tapFrameMessages: (fn: (ctx: unknown, msg: unknown) => void) => { b.tap = fn; return () => {}; },
}));
const { wireCopyFrames } = await import("./copyFrames");

const HERE = "local:ws_1", WORK = "local:ws_2", ATLAS = "acct_1/ws_9";
const CANVAS = { appId: "dev.mini.canvas", ready: true, context: { workspace: HERE } } as unknown as FrameCtx;
const TEAM = { appId: "dev.mini.canvas", ready: true, context: { account: "acct_1", org: "org_1", workspace: ATLAS } } as unknown as FrameCtx;
b.frames.push(CANVAS, { appId: "dev.mini.notes", ready: true });
const tree = (locals: [string, string][], team = true) => ({
  active: { workspace: HERE }, local: locals.map(([id, name]) => ({ id, name })),
  accounts: team ? [{ id: "acct_1", status: "online", user: { id: "u" }, orgs: [{ id: "org_1", name: "Acme", role: "member", workspaces: [{ id: ATLAS, name: "Atlas", role: "member", projects: [] }] }] }] : [],
}) as never;
const app = (o: { enabled?: boolean; actions?: string[] } = {}) => ({ id: "dev.mini.canvas", enabled: o.enabled ?? true, manifest: { id: "dev.mini.canvas", name: "Canvas", views: [{ id: "main" }], capabilities: [], actions: (o.actions ?? [COPY_ACTION]).map((id) => ({ id })) } });
let there: Record<string, unknown[]>;
const COPY = { type: "board.copy", title: "Roadmap", scope: "board", count: 12, shapes: '{"v":1}' };
const ask = async (from: unknown = CANVAS, m: object = {}) => { await act(async () => { b.tap?.(from, { ...COPY, ...m } as AppMessage); }); await flush(); };
const flush = () => act(async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); });

let root: HTMLElement;
const sheet = () => document.querySelector<HTMLElement>(".copy-sheet");
const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>(".copy-sheet button")].find((x) => (x.getAttribute("aria-label") ?? x.textContent) === name);
const click = async (name: string) => { await act(async () => { button(name)?.click(); }); await flush(); };
const rows = () => [...document.querySelectorAll<HTMLElement>(".copy-to .mini-radio")].map((r) => [r.querySelector("span:last-child")?.textContent, r.querySelector("input")?.disabled ? "off" : r.querySelector("input")?.checked ? "chosen" : "free"]);
const pick = async (i: number) => { await act(async () => { document.querySelectorAll<HTMLInputElement>(".copy-to input")[i].click(); }); };
const invoked = () => vi.mocked(api.invoke).mock.calls.map(([r]) => r);

beforeEach(async () => {
  there = { [WORK]: [app()], [ATLAS]: [app()], [HERE]: [app()] };
  vi.spyOn(api, "shellApps").mockImplementation(async (q) => (there[q?.get("workspace") ?? ""] ?? []) as never);
  vi.spyOn(api, "invoke").mockResolvedValue({ status: "ok", output: { title: "Roadmap" }, invocation: "i" });
  vi.spyOn(api, "policyIn").mockResolvedValue({ org: "org_1", account: "acct_1", role: "member", fetchedAt: 1, stale: false, policy: {}, enforcement: {}, warnings: [] });
  vi.spyOn(api, "contexts").mockImplementation(async () => store.contexts.peek() as never);
  resetOtherWorkspaceForTests();
  presenting.value = false; store.toasts.value = [];
  store.contexts.value = tree([[HERE, "Home"], [WORK, "Work"]]);
  wireCopyFrames();
  b.sent = [];
  root = document.createElement("div"); document.body.append(root);
  await act(async () => { render(h(CopySheet, {}), root); });
});
afterEach(async () => { await act(async () => { closeCopySheet(); render(null, root); }); root.remove(); presenting.value = false; store.contexts.value = null; vi.restoreAllMocks(); });

describe("the frames", () => {
  it("tells Canvas only that there is somewhere to copy to, and takes it back while someone else may be looking", async () => {
    store.contexts.value = tree([[HERE, "Home"]], false);
    expect(canCopyAway.value).toBe(false);
    b.sent = [];
    store.contexts.value = tree([[HERE, "Home"], [WORK, "Work"]]);
    presenting.value = true;
    expect(b.sent).toEqual([{ to: "dev.mini.canvas", name: "labs.boardcopy", args: { on: true } }, { to: "dev.mini.canvas", name: "labs.boardcopy", args: { on: false } }]);
  });
  it("hears no other app, and nobody while presenting or with one workspace; asking alone copies nothing", async () => {
    await ask({ appId: "dev.mini.notes", ready: true });
    await ask({ appId: "dev.mini.agent", ready: true });
    expect(copySheet.value).toBeNull();
    presenting.value = true;
    await ask();
    presenting.value = false;
    expect(copySheet.value).toBeNull();
    store.contexts.value = tree([[HERE, "Home"]], false);
    await ask();
    expect(copySheet.value).toBeNull();
    store.contexts.value = tree([[HERE, "Home"], [WORK, "Work"]]);
    await ask();
    expect(sheet()).not.toBeNull();
    expect(api.invoke).not.toHaveBeenCalled();
  });
  it("goes while presenting starts, and its names with it", async () => {
    await ask();
    await act(async () => { presenting.value = true; });
    expect(sheet()).toBeNull();
    expect(document.body.textContent).not.toMatch(/Roadmap|Atlas/);
  });
});

describe("the sheet", () => {
  it("lists the other workspaces with their kind, says what goes and what stays, and copies to the one chosen on the press", async () => {
    await ask();
    expect(sheet()?.querySelector("h2")?.textContent).toBe("Copy this board to another workspace");
    expect(rows()).toEqual([["WorkPersonal", "chosen"], ["AtlasTeam", "free"]]);
    expect(document.activeElement?.matches(".copy-to input:checked")).toBe(true);
    const text = sheet()?.textContent ?? "";
    for (const w of ["a board of your own there", "Nothing is shared", "Goes along", "Links to web pages", "Stays here", "Comments, votes and chat", "History and speaker notes", "Links to notes, chats and PDFs", "Named “Roadmap” there, with 12 shapes."]) expect(text).toContain(w);
    await pick(1);
    expect(api.invoke).not.toHaveBeenCalled();
    await click("Copy board");
    expect(invoked()).toEqual([{ action: COPY_ACTION, context: { account: "acct_1", org: "org_1", workspace: ATLAS }, input: { board: expect.stringMatching(/^canvas\.copy\.[0-9a-f-]{36}$/), title: "Roadmap", shapes: '{"v":1}' } }]);
    expect(sheet()).toBeNull();
    const open = vi.spyOn(store.hooks, "openFromOther");
    expect(store.toasts.value.at(-1)).toMatchObject({ text: "Copied to Atlas.", action: "Open it" });
    open.mockRestore();
  });
  it("copies on Enter from the list, closes on Escape, and says what it copies on its button", async () => {
    await ask(CANVAS, { scope: "selection", count: 3 });
    expect([button("Copy 3 shapes")?.disabled, sheet()?.querySelector("h2")?.textContent]).toEqual([false, "Copy 3 shapes to another workspace"]);
    await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(sheet()).toBeNull();
    await ask(CANVAS, { scope: "frame", count: 1 });
    expect(button("Copy frame")).toBeDefined();
    await act(async () => { document.querySelector(".copy-to input")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    await flush();
    expect(invoked()).toHaveLength(1);
  });
  it("says on the row why a workspace can't take it: no Canvas, turned off, too old, unread", async () => {
    store.contexts.value = tree([[HERE, "Home"], [WORK, "Work"], ["local:ws_3", "Club"], ["local:ws_4", "Old"], ["local:ws_5", "Lost"]], false);
    there = { [WORK]: [], "local:ws_3": [app({ enabled: false })], "local:ws_4": [app({ actions: ["canvas.board.forget.v1"] })] };
    vi.mocked(api.shellApps).mockImplementation(async (q) => { const w = q?.get("workspace") ?? ""; if (w === "local:ws_5") throw new Error("down"); return there[w] as never; });
    await ask();
    expect(rows()).toEqual([["WorkCanvas is not installed there", "off"], ["ClubCanvas is turned off there", "off"], ["OldCanvas needs an update there", "off"], ["LostCould not be read just now", "off"]]);
    expect(button("Copy board")?.disabled).toBe(true);
    await click("Copy board");
    expect(api.invoke).not.toHaveBeenCalled();
  });
  it("asks nothing where there is one place to go", async () => {
    store.contexts.value = tree([[HERE, "Home"], [WORK, "Work"]], false);
    await ask();
    expect([rows(), sheet()?.querySelector(".copy-one")?.textContent]).toEqual([[], "WorkPersonal"]);
    expect(document.activeElement).toBe(button("Copy board"));
    await click("Copy board");
    expect(invoked()[0].context).toEqual({ workspace: WORK });
  });
  it("offers the workspaces beside the one the board is in, not the one in front", async () => {
    await ask(TEAM);
    expect(rows().map((r) => r[0])).toEqual(["HomePersonal", "WorkPersonal"]);
  });
  it("keeps the sheet with the reason when it fails, and the next press makes the same board", async () => {
    vi.mocked(api.invoke).mockRejectedValueOnce(new HostError(409, { code: "conflict", message: "That workspace has 100 boards, as many as Canvas keeps. Delete one there first." } as never));
    await ask();
    await click("Copy board");
    expect(sheet()?.querySelector('[role="alert"]')?.textContent).toContain("100 boards");
    expect(store.toasts.value).toEqual([]);
    await click("Copy board");
    const [a, z] = invoked();
    expect((a.input as { board: string }).board).toBe((z.input as { board: string }).board);
    await ask();
    await click("Copy board");
    expect((invoked()[2].input as { board: string }).board).not.toBe((a.input as { board: string }).board);
  });
  it("does not count an answer that waits for a yes, or a no, as copied", async () => {
    vi.mocked(api.invoke).mockResolvedValueOnce({ status: "pending", request: "r", expiresAt: 1, invocation: "i" });
    await ask();
    await click("Copy board");
    expect(sheet()?.querySelector('[role="alert"]')?.textContent).toContain("nothing was copied");
    expect(store.toasts.value).toEqual([]);
  });
  it("copies nothing to a workspace that went away while the sheet was open", async () => {
    await ask();
    vi.mocked(api.contexts).mockImplementation(async () => tree([[HERE, "Home"]]));
    await click("Copy board");
    expect(api.invoke).not.toHaveBeenCalled();
    expect(sheet()?.querySelector('[role="alert"]')?.textContent).toContain("Work is not one of your workspaces any more");
    expect(rows().map((r) => r[0])).toEqual([]);
  });
});

describe("an organisation that keeps its data in", () => {
  const rule = (allowExport: unknown, o = {}) => vi.mocked(api.policyIn).mockResolvedValue({ org: "org_1", account: "acct_1", role: "member", fetchedAt: 1, stale: false, policy: { data: { allowExport } } as never, enforcement: {}, warnings: [], ...o });
  it("lets nothing out of its workspaces, and says so", async () => {
    rule(false);
    await ask(TEAM);
    expect(api.policyIn).toHaveBeenCalledWith({ account: "acct_1", org: "org_1", workspace: ATLAS });
    expect(sheet()?.textContent).toContain(KEPT_IN);
    expect(button("Copy board")).toBeUndefined();
    expect(api.invoke).not.toHaveBeenCalled();
  });
  it("is asked again on the press, in case the rule came while the sheet was open", async () => {
    rule(true);
    await ask(TEAM);
    rule(false);
    await click("Copy board");
    expect(api.invoke).not.toHaveBeenCalled();
    expect(sheet()?.querySelector('[role="alert"]')?.textContent).toContain(KEPT_IN);
  });
  it("copies nothing until its rules are read, and does not ask for a personal board", async () => {
    vi.mocked(api.policyIn).mockRejectedValue(new Error("down"));
    await ask(TEAM);
    expect(sheet()?.textContent).toContain(RULES_UNREAD);
    rule(true);
    await click("Try again");
    expect(button("Copy board")?.disabled).toBe(false);
    rule(undefined, { fetchedAt: null });
    expect(await mayLeave({ account: "acct_1", org: "org_1", workspace: ATLAS })).toBe("unknown");
    vi.mocked(api.policyIn).mockClear();
    expect(await mayLeave({ workspace: HERE })).toBe("yes");
    expect(api.policyIn).not.toHaveBeenCalled();
  });
});
