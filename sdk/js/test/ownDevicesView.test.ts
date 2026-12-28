// @vitest-environment happy-dom
// What the line in a made app says of a person's own records on their other computers.
import { afterEach, expect, it, vi } from "vitest";
import type { OwnClash, OwnDevices, OwnState } from "../src/ownDevices";
import { barView, mountTeamBar, type TableWords } from "../src/teamBar";
import type { TeamRecords, TeamState } from "../src/teamRecords";
import { tick } from "./harness";

const words: TableWords = { deals: { one: "deal", many: "deals", title: "name", fields: [{ name: "name", type: "text" }, { name: "stage", type: "choice" }] } };
const base = { available: true, workspace: "Design", shared: false, using: "mine", undecided: false, readOnly: false, offline: false, removed: false, opening: false, canShare: true, canStop: false, canDelete: false, kept: false, unsent: 0, news: 0, here: [], talk: false, can: "manage", there: "manage" } as unknown as TeamState;
function setup(own: Partial<OwnState> = {}, team: Partial<TeamState> = {}, o: { mine?: number; files?: boolean; clashes?: OwnClash[] } = {}) {
  let s: OwnState = { at: "off", busy: false, offline: false, large: 0, clashes: 0, ...own };
  const subs = new Set<() => void>(), to = (next: Partial<OwnState>) => { s = { ...s, ...next }; for (const cb of subs) cb(); };
  let clashes = o.clashes ?? [];
  const d = {
    state: () => s, onState: (cb: () => void) => { subs.add(cb); return () => subs.delete(cb); }, clashes: () => clashes,
    start: vi.fn(async () => to({ at: "on" })), leave: vi.fn(async () => to({ at: "off" })), stop: vi.fn(async () => to({ at: "off" })),
    settle: vi.fn(async (key: string) => { clashes = clashes.filter((c) => c.key !== key); to({}); }), dismiss: vi.fn(() => to({ notice: undefined })),
  };
  const state = { ...base, ...team };
  const t = { state: () => state, onState: () => () => {}, countMine: async () => o.mine ?? 0, news: () => [], people: () => [], comments: () => [], records: () => [], approvals: () => [], abroad: () => false, me: () => ({ id: "me", name: "Kim Park" }), roles: () => null, may: () => true } as unknown as TeamRecords;
  const app = { words, devices: { own: d as unknown as OwnDevices, files: !!o.files } };
  const says = (panel: Parameters<typeof barView>[1] = "none") => { const v = barView(state, panel, o.mine ?? 0, t, app); return v && { text: v.text, more: v.more, buttons: v.choices.map((c) => c.label) }; };
  return { d, t, app, says, to };
}
const bar = () => document.querySelector<HTMLElement>("[data-mini-team-bar]");
const press = async (label: string, trusted = true) => {
  const b = [...(bar()?.querySelectorAll("button") ?? [])].find((x) => x.textContent === label);
  if (!b) throw new Error(`no "${label}" in: ${bar()?.textContent}`);
  const e = new MouseEvent("click", { bubbles: true, cancelable: true });
  if (trusted) Object.defineProperty(e, "isTrusted", { value: true });
  b.dispatchEvent(e); await tick();
};
let off: (() => void) | undefined;
afterEach(() => { off?.(); off = undefined; document.body.innerHTML = ""; document.head.innerHTML = ""; });

it("offers it beside sharing, says where the copy goes and who sees it, and only a person's press turns it on", async () => {
  const s = setup({}, {}, { mine: 3, files: true });
  off = mountTeamBar(s.t, document, undefined, s.app); await tick();
  expect(bar()?.textContent).toBe("Only you can see these recordsShareUse on my other computers");
  // The line at rest asks nothing, so it stays a line.
  expect(bar()?.hasAttribute("data-open")).toBe(false);
  await press("Use on my other computers");
  expect(bar()?.textContent).toContain("A copy of your 3 records, saved views, templates and layout goes to Design, where only you can see it. Pictures and files stay on the computer you added them on.");
  await press("Use on my other computers", false);
  expect(s.d.start).not.toHaveBeenCalled();
  await press("Use on my other computers");
  expect(s.d.start).toHaveBeenCalledOnce();
  expect(bar()?.textContent).toBe("Only you can see these recordsThey are on your other computers too.ShareMy computers");
  await press("My computers");
  expect([...(bar()?.querySelectorAll("button") ?? [])].map((b) => b.textContent)).toEqual(["Stop on this computer", "Stop everywhere and delete the copy", "Close"]);
  await press("Stop on this computer");
  expect(s.d.leave).toHaveBeenCalledOnce();
  expect(bar()?.textContent).toBe("Only you can see these recordsShareUse on my other computers");
});

it("says nothing of it where there is nothing for it, and offers it also to who cannot share", () => {
  expect(setup({ at: "none" }).says()).toEqual({ text: "Only you can see these records", more: undefined, buttons: ["Share"] });
  expect(setup({ at: "none" }, { canShare: false }).says()).toBeNull();
  expect(setup({}, { canShare: false }).says()?.buttons).toEqual(["Use on my other computers"]);
  expect(setup({}, { barred: true, shared: true, canShare: false, sharedBy: "Lee" } as never).says()?.buttons).toEqual(["Use on my other computers"]);
  expect(setup({}, { shared: true }).says()?.buttons).toEqual(["Open the shared records", "Use on my other computers"]);
  // What a teammate shares is asked first: one question at a time.
  expect(setup({ at: "asked" }, { shared: true, undecided: true, sharedBy: "Lee" }).says()?.buttons).toEqual(["Open the shared records", "Keep using mine"]);
  // Over shared records it only stands behind Manage.
  const team = setup({ at: "asked" }, { shared: true, using: "team" });
  expect(team.says()?.buttons).toEqual(["Manage"]);
  expect(team.says("manage")?.buttons).toContain("My own on my other computers…");
});

it("a second computer with records of its own is asked by itself, with how many there are", async () => {
  const s = setup({ at: "asked" }, {}, { mine: 2 });
  off = mountTeamBar(s.t, document, undefined, s.app); await tick();
  expect(bar()?.textContent).toContain("You use this app's records on another computer too.This computer has 2 records of its own. Add it, and each computer has all of them.");
  expect(bar()?.getAttribute("data-open")).toBe("");
  await press("Not now");
  expect(s.d.leave).toHaveBeenCalledOnce();
  expect(bar()?.textContent).not.toContain("another computer");
});

it("the same thing changed on two computers: both are shown, and the person chooses", async () => {
  const at = Date.now(), clash = (key: string, field: string, mine: string, theirs: string): OwnClash => ({ key, table: "deals", id: "a", field, mine, theirs, value: { name: "Acme", stage: theirs }, at });
  const s = setup({ at: "on" }, {}, { clashes: [clash("1", "stage", "Won", "Lost"), { key: "2", table: "", id: "s:app:views:deals", mine: "[]", theirs: "[1]", value: {}, at }] });
  off = mountTeamBar(s.t, document, undefined, s.app); await tick();
  expect(bar()?.textContent).toContain("You changed 2 of the same things on two computers.What the other computer has shows here. What you did on this one is kept until you choose.");
  await press("Choose");
  const rows = [...(bar()?.querySelectorAll("li") ?? [])].map((li) => li.textContent);
  expect(rows[0]).toContain("Stage of Acme");
  expect(rows[0]).toContain("This computer: Won\nOther computer: Lost");
  expect(rows[1]).toContain("A saved viewYou changed it on both computers.");
  expect(bar()?.textContent).not.toContain("[1]");
  await press("Use this computer's");
  expect(s.d.settle).toHaveBeenCalledWith("1", "mine");
  await press("Keep the other's");
  expect(s.d.settle).toHaveBeenLastCalledWith("2", "theirs");
  expect(bar()?.textContent).toContain("They are on your other computers too.");
});

it("says what happened, that it waits for the connection, and what is too large", () => {
  expect(setup({ at: "on", notice: "A record you changed here was removed on your other computer. It is kept." }).says()).toMatchObject({ text: expect.stringContaining("It is kept."), buttons: ["Got it"] });
  expect(setup({ at: "on", offline: true }).says()?.more).toBe("You are offline. What you change goes to your other computers when you are back.");
  expect(setup({ at: "on", large: 1 }).says("devices")?.more).toContain("1 item is too large to go along and stays here.");
  expect(setup({ at: "off", offline: true }).says()?.buttons).toEqual(["Share"]);
});
