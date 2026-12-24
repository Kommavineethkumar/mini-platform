// @vitest-environment happy-dom
// Words a workspace shares, in Settings: the person's own beside the team's, one of theirs shared on a press that shows it and where it
// goes, and a teammate's turned off for oneself.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CollabScope } from "@mini/types";
import { fixesKeyFor, FIXES_KEY } from "../src/core/wordFixes";
import { teamWordKey } from "../src/core/teamWords";
import type { WordTeam } from "../src/session/wordTeam";
import { PERSONAL, portal, scopeOf } from "./teamRoom";

const frame = vi.hoisted(() => ({ collab: undefined as unknown, workspace: "acct/ws_team", kv: new Map<string, unknown>(), broken: false }));
vi.mock("@mini/sdk", async (original) => {
  const real = await original<typeof import("@mini/sdk")>();
  const over: Record<string, unknown> = {
    kv: { get: async (k: string) => frame.kv.get(k), set: async (k: string, v: unknown) => { if (frame.broken) throw new Error("sqlite: full"); frame.kv.set(k, v); }, delete: async (k: string) => { frame.kv.delete(k); } },
    on: () => () => {}, shared: { did: () => {}, show: () => {}, onOpen: () => () => {} },
  };
  return { ...real, mini: new Proxy(real.mini, { get: (t, k) => (k === "collab" ? frame.collab : k === "context" ? { workspace: frame.workspace } : typeof k === "string" && k in over ? over[k] : Reflect.get(t, k)) }) };
});
const { WordFixSettings } = await import("../src/ui/WordFixList");
const { useTeamWords, useWordFixes } = await import("../src/ui/useWordFixes");
const { openWordTeam } = await import("../src/session/wordTeam");

const SAM = fixesKeyFor("usr_sam");
const Settings = () => { const fixes = useWordFixes(), words = useTeamWords(); return fixes ? <WordFixSettings fixes={fixes} team={words} /> : null; };
let root: HTMLElement, net: ReturnType<typeof portal>;
const settled = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const show = async (scope: CollabScope) => { const c = net.collab(scope); frame.collab = c; await act(() => render(<Settings />, root)); await settled(); return c; };
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error(`missing in ${root.textContent}`); return v; };
const button = (text: string, within: ParentNode = document) => [...within.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").includes(text));
const press = async (text: string, within?: ParentNode) => { const b = must(button(text, within)); b.focus(); await act(() => b.click()); await settled(); };
const teammate = async (name = "Kim"): Promise<WordTeam> => must(await openWordTeam(net.collab(scopeOf(name))));
const said = () => root.textContent ?? "";
const shared = () => [...root.querySelectorAll(".fix-team li")].map((li) => li.textContent);

beforeEach(() => { root = document.createElement("div"); root.className = "voice"; document.body.append(root); net = portal(); frame.kv.clear(); frame.workspace = "acct/ws_team"; frame.broken = false; });
afterEach(async () => { await act(() => render(null, root)); document.body.textContent = ""; });

it("a personal workspace shows none of this and opens no room", async () => {
  frame.workspace = "local:mine"; frame.kv.set(FIXES_KEY, [{ from: "Pria", to: "Priya" }]);
  await show(PERSONAL);
  expect(said()).toContain("They stay in Mini until you remove them."); expect(said()).not.toMatch(/Yours|Shared/); expect(button("Share")).toBeUndefined(); expect(net.open).toBe(0);
});

it("shares one of mine after showing exactly what goes and where, and nothing before that", async () => {
  frame.kv.set(SAM, [{ from: "Pria", to: "Priya" }, { from: "Jura", to: "Jira" }]);
  const kim = await teammate();
  await show(scopeOf("Sam"));
  expect(said()).toContain("Nothing yet."); expect(said()).toContain("Shared with Design");
  await press("Share “Priya”");
  const dialog = must(document.querySelector('[role="dialog"]'));
  expect(dialog.textContent).toContain("Share with everyone in Design?"); expect(dialog.querySelector("dl")?.textContent).toBe("When Voice hearsPriait writesPriya");
  expect(net.rows.size).toBe(0);
  await press("Cancel", dialog); expect([net.rows.size, document.querySelector('[role="dialog"]')]).toEqual([0, null]);
  await press("Share “Priya”"); await press("Share with the workspace");
  expect(kim.list().map(({ from, to, by }) => [from, to, by])).toEqual([["Pria", "Priya", "Sam"]]);
  expect(JSON.stringify([...net.rows.values()])).not.toContain("Jira");
  expect(shared()).toEqual(["Pria becomes PriyaShared by youStop sharing"]);
  expect(button("Share “Priya”")).toBeUndefined(); expect(said()).toContain("“Priya” is shared with everyone in Design.");
  expect(document.activeElement).toBe(button("Remove “Pria”"));
  await press("Stop sharing “Priya”");
  expect([kim.list(), shared()]).toEqual([[], []]); expect(said()).toContain("“Priya” is no longer shared."); expect(root.contains(document.activeElement)).toBe(true);
  expect(frame.kv.get(SAM)).toHaveLength(2);
});

it("says why a word is not one to share, and shares nothing", async () => {
  frame.kv.set(SAM, [{ from: "nope", to: "yes" }]);
  await show(scopeOf("Sam")); await press("Share “yes”");
  expect(said()).toContain("a word people use to ask for things, so a shared word cannot change it."); expect(document.querySelector('[role="dialog"]')).toBeNull(); expect(net.rows.size).toBe(0);
});

it("shows a teammate's with their name, turned off for me alone, and mine used instead where I have one", async () => {
  const kim = await teammate(); await kim.share({ from: "Pria", to: "Priya" }); await kim.share({ from: "Jura", to: "Jira" });
  frame.kv.set(SAM, [{ from: "jura", to: "JIRA" }]);
  await show(scopeOf("Sam"));
  expect(shared()).toEqual(["Pria becomes PriyaShared by Kim", "Jura becomes JiraShared by Kim · Yours is used for you"]);
  expect(button("Stop sharing")).toBeUndefined(); expect(button("Share “JIRA”")).toBeUndefined(); expect(root.querySelectorAll('[role="switch"]')).toHaveLength(1);
  const before = net.rows.size;
  await press("Use “Priya” for “Pria”");
  expect(shared()[0]).toContain("Off for you"); expect(must(root.querySelector('[role="switch"]')).getAttribute("aria-checked")).toBe("false");
  expect([kim.list().length, net.rows.size]).toEqual([2, before]);
  await act(() => render(null, root)); await show(scopeOf("Sam")); expect(shared()[0]).toContain("Off for you");
  frame.broken = true; await press("Use “Priya” for “Pria”"); expect(said()).toContain("could not be saved"); expect(shared()[0]).toContain("Off for you");
  await act(async () => { await kim.stop(teamWordKey("Pria")); }); await settled(); expect(shared()).toHaveLength(1);
});

it("each person who signs in on this computer has a list of their own", async () => {
  frame.kv.set(SAM, [{ from: "Pria", to: "Priya" }]);
  await show(scopeOf("Kim")); expect(said()).not.toContain("Priya");
});

it("a viewer uses them and is offered no share; without a connection the last list stays, and what is shared waits", async () => {
  const kim = await teammate(); await kim.share({ from: "Pria", to: "Priya" });
  frame.kv.set(fixesKeyFor("usr_lee"), [{ from: "Jura", to: "Jira" }]); frame.kv.set(SAM, [{ from: "Jura", to: "Jira" }]);
  await show(scopeOf("Lee", "viewer"));
  expect(button("Share")).toBeUndefined(); expect(said()).toContain("To share one, ask someone who manages the workspace."); expect(shared()).toHaveLength(1);
  await act(() => render(null, root)); await show(scopeOf("Sam"));
  await act(() => net.connect(false)); await settled();
  expect(said()).toContain("You are offline. This is what was here last."); expect(shared()).toHaveLength(1);
  await press("Share “Jira”"); await press("Share with the workspace");
  expect(said()).toContain("“Jira” goes to everyone in Design when you are back online.");
  expect(shared()[1]).toContain("Waiting to send"); expect(kim.list()).toHaveLength(1);
  await act(() => net.connect(true)); await settled();
  expect(said()).not.toMatch(/Waiting to send|offline/); expect(kim.list()).toHaveLength(2);
});

it("two turned off one right after the other are both off", async () => {
  const kim = await teammate(); await kim.share({ from: "Pria", to: "Priya" }); await kim.share({ from: "Jura", to: "Jira" });
  await show(scopeOf("Sam"));
  await act(() => { for (const b of root.querySelectorAll<HTMLElement>('[role="switch"]')) b.click(); }); await settled();
  expect(shared().every((s) => s?.includes("Off for you"))).toBe(true);
  await act(() => render(null, root)); await show(scopeOf("Sam")); expect(shared().every((s) => s?.includes("Off for you"))).toBe(true);
});

it("the question whether to share a word does not come up again over another team", async () => {
  frame.kv.set(SAM, [{ from: "Pria", to: "Priya" }]);
  const c = await show(scopeOf("Sam")); await press("Share “Priya”");
  await act(() => c.setScope({ ...scopeOf("Sam"), key: "w:acc/org/ws_2", workspaceId: "ws_2", label: { workspace: "Sales" } })); await settled();
  expect(said()).toContain("Shared with Sales"); expect(document.querySelector('[role="dialog"]')).toBeNull();
});

it("shows a long list a few at a time, and a room that does not open can be tried again", async () => {
  const kim = await teammate();
  for (let i = 0; i < 10; i++) await kim.share({ from: `Zor${String.fromCharCode(97 + i)}`, to: `Zorr${String.fromCharCode(97 + i)}` });
  const c = net.collab(scopeOf("Sam")); let broken = true;
  frame.collab = { ...c, room: (...a: Parameters<typeof c.room>) => (broken ? Promise.reject(new Error("no")) : c.room(...a)) };
  await act(() => render(<Settings />, root)); await settled();
  expect(said()).toContain("Your own still work.");
  broken = false; await press("Try again"); expect(shared()).toHaveLength(8);
  await press("Show 2 more"); expect(shared()).toHaveLength(10);
});

it("follows the person to another workspace, and leaves no room open", async () => {
  const kim = await teammate(); await kim.share({ from: "Pria", to: "Priya" });
  const c = await show(scopeOf("Sam")); expect(net.open).toBe(2);
  await act(() => c.setScope(PERSONAL)); await settled(); expect([net.open, root.querySelector(".fix-team")]).toEqual([1, null]);
  await act(() => c.setScope(scopeOf("Sam"))); await settled(); expect(shared()).toHaveLength(1);
  await act(() => render(null, root)); expect(net.open).toBe(1);
});
