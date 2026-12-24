// @vitest-environment happy-dom
// A shared view that a team uses together: Sam's screen here, Kim beside it over the same portal.
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CollabRole } from "@mini/types";
import type { Json } from "../src/core/together";
import { TOGETHER_TEMPLATES } from "../src/core/samples";
import { Session, type Tool } from "../src/core/session";
import { sourceMark, viewKey } from "../src/core/teamViews";
import type { TeamAccess } from "../src/services";
import { openTeamBook } from "../src/teamBook";
import { openTeamPins } from "../src/teamPins";
import { openTeamValue, type TeamValue } from "../src/teamValue";
import { openTeamViews, type TeamViews } from "../src/teamViews";
import { Tools } from "../src/ui/Tools";
import { makeProps } from "./surface-fixtures";
import { device, miniItems, portal, teamScope } from "./teamNet";
import { click, menuItem, mount, must, settle } from "./ui-helpers";

const source = (id: string) => must(TOGETHER_TEMPLATES.find((t) => t.id === id)).source;
const [POLL, BRING] = [source("poll"), source("bring")];
const ID = "abcdef12", KIM = viewKey("usr_kim", ID);
/** A copy of what Kim shares, as Sam added it. */
const copy = (src: string, over: Partial<Tool> = {}): Tool => ({ id: "shared", title: "Together", source: src, enabled: true, from: { key: KIM, took: sourceMark(src) }, ...over });

// The views and what is in one are two rooms; the portal played here holds one.
let net: ReturnType<typeof portal>, inside: ReturnType<typeof portal>, kim: TeamViews, value: TeamValue, current: ReturnType<typeof mount> | undefined;
beforeEach(async () => {
  [net, inside] = [portal(), portal()];
  kim = await openTeamViews(device(teamScope("member", "Kim"), net));
  value = await openTeamValue(device(teamScope("member", "Kim"), inside), KIM);
});
afterEach(() => { current?.unmount(); current = undefined; kim.close(); value.close(); });

async function open({ role = "member" as CollabRole, mine = [] as Tool[], over = {} as Partial<TeamAccess> } = {}) {
  const dev = device(teamScope(role, "Sam"), net), items = miniItems(), closed = vi.fn();
  const openValue = vi.fn(async (key: string) => { const v = await openTeamValue(device(teamScope(role, "Sam"), inside), key), close = v.close.bind(v); v.close = () => { closed(); close(); }; return v; });
  const team: TeamAccess = {
    where: () => ({ key: dev.scope().key, name: "Design" }), onWhere: (f) => dev.onScope(f),
    open: () => openTeamBook(dev), openViews: () => openTeamViews(dev), openValue, openPins: () => openTeamPins(dev), session: () => new Session(), items, ...over,
  };
  const t = makeProps({ team });
  await t.services.session.loadTools(mine);
  current = mount(<Tools {...t.props} />);
  await settle();
  return { ...t, session: t.services.session, items, openValue, closed, ui: current };
}
/** Long enough for a change to be drawn: drawings keep a tenth of a second between them. */
const drawn = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 150)); }); await settle(); };
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === text);
const press = async (text: string) => { await click(must(button(text), text)); await drawn(); };
const row = async (title: string) => { await click(must(current).qa(".sf-tool-title").find((b) => (b.querySelector(".sf-opt-title") ?? b).textContent === title)); await settle(); };
const panel = () => must(must(current).q("main")).textContent ?? "";
const dialog = () => must(document.querySelector<HTMLElement>('[role="dialog"]'));
const picks = () => must(current).qa(".sf-pick").map((p) => `${p.getAttribute("aria-pressed") === "true" || p.dataset.on ? "* " : ""}${p.querySelector(".sf-pick-label")?.textContent}${p.querySelector(".sf-pick-detail") ? ` | ${p.querySelector(".sf-pick-detail")?.textContent}` : ""}`);
const pick = async (label: string) => { await click(must(current).qa("button.sf-pick").find((b) => b.querySelector(".sf-pick-label")?.textContent === label)); await drawn(); };
const type = (v: string) => act(() => { const f = must(must(current).q(".sf-pick-ask input")) as HTMLInputElement; f.value = v; f.dispatchEvent(new Event("input", { bubbles: true })); });
const shares = async (src = POLL, over: object = {}) => { await act(async () => { await kim.share(ID, { title: "Together", about: "", source: src, together: true, ...over }); }); await settle(); };
const puts = async (over: Record<string, Json | null>) => { await act(async () => { await value.change(new Map(Object.entries(over))); }); await drawn(); };

describe("sharing a view to use together", () => {
  it("is offered for a team only, tried alone first, and marked only when its author ticks it", async () => {
    const t = await open();
    await press("New view");
    await click(menuItem("Quick poll")); await drawn();
    expect(panel()).toContain("Try it here. Only you see this, and it is not kept.");
    await pick("Friday");
    expect(picks()).toEqual(["Monday", "Wednesday", "* Friday | 1: You"]);
    expect([net.entries.size, inside.entries.size, t.openValue.mock.calls.length]).toEqual([0, 0, 0]);

    await click(must(current).q('.sf-toolbar [aria-label="More"]')); await click(menuItem("Share with Design")); await settle();
    const box = must(dialog().querySelector<HTMLInputElement>('input[type="checkbox"]'));
    expect(box.checked).toBe(false);
    expect(dialog().textContent).toContain("What people do in it is seen by everyone in Design, with their name.");
    expect(dialog().textContent).toContain("What you put in it while you tried it");
    await click(box);
    await press("Share the view");
    expect(Object.values(net.live())).toEqual([{ v: 1, title: "Quick poll", about: "", source: POLL, by: "Sam", together: true }]);
    expect(inside.entries.size).toBe(0);
    await press("Open together");
    expect(picks()).toEqual(["Monday", "Wednesday", "Friday"]);
  });

  it("is not offered to anyone in a personal workspace, nor for a view that has no such part", async () => {
    await open({ over: { where: () => null } });
    expect(document.body.textContent).not.toMatch(/together|poll/i);
    current?.unmount();
    await open({ mine: [{ id: "m", title: "Mine", source: `defineView({ title: "Mine", build: (v) => list(v) });`, enabled: true }] });
    await click(must(current).q('.sf-toolbar [aria-label="More"]')); await click(menuItem("Share with Design")); await settle();
    expect(dialog().querySelector('input[type="checkbox"]')).toBeNull();
  });
});

describe("using a view together", () => {
  it("runs nothing and opens no room until the person's own copy is on and they press", async () => {
    await shares();
    const t = await open();
    await row("Together");
    expect(panel()).toContain("What people do in this view is seen by everyone in Design, with their name. Add a copy and turn it on to use it with them.");
    expect(button("Open together")).toBeUndefined();
    await press("Add a copy");
    expect(panel()).toContain("Design uses this view together. Turn it on to use it with them.");
    await click(t.ui.q('button[role="switch"]')); await drawn();
    expect(t.openValue).not.toHaveBeenCalled();
    await press("Open together");
    expect(t.openValue.mock.calls).toEqual([[KIM]]);
    expect(t.items.named).toEqual({ key: KIM, title: "Together" });
    expect(panel()).not.toContain("does not run here");
    expect(picks()).toEqual(["Monday", "Wednesday", "Friday"]);
    // Leaving it leaves the room.
    await press("Show the script");
    expect([t.closed.mock.calls.length, panel().includes("defineView")]).toEqual([1, true]);
  });

  it("shows each what the others do, under their names, and changes by a press", async () => {
    await shares();
    await open({ mine: [copy(POLL)] });
    await click(must(current).q(".sf-shared-row")); await settle(); await press("Open together");
    await puts({ "m/usr_kim": "Friday" });
    expect(picks()).toEqual(["Monday", "Wednesday", "Friday | 1: Kim"]);
    await pick("Friday");
    expect(picks()).toEqual(["Monday", "Wednesday", "* Friday | 2: Kim, You"]);
    expect(value.rows.map((r) => [r.by, r.value])).toEqual([["You", "Friday"], ["Sam", "Friday"]]);
    await pick("Monday");
    expect(value.rows.map((r) => r.value)).toEqual(["Friday", "Monday"]);
  });

  it("adds to a list with the keyboard, keeps the words when they are refused, and removes with the keyboard kept near", async () => {
    await shares(BRING);
    await open({ mine: [copy(BRING)] });
    await click(must(current).q(".sf-shared-row")); await settle(); await press("Open together");
    const send = async () => { await act(async () => { must(must(current).q(".sf-pick-ask")).dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); await drawn(); };
    type("ghp_abcdefghijklmnopqrstuvwxyz0123456789"); await send();
    expect(panel()).toContain("That looks like a secret, so it was not shared.");
    expect((must(current).q(".sf-pick-ask input") as HTMLInputElement).value).toContain("ghp_");
    for (const what of ["<b>Cake</b>", "Plates"]) { type(what); await send(); }
    expect((must(current).q(".sf-pick-ask input") as HTMLInputElement).value).toBe("");
    expect(picks()).toEqual(["<b>Cake</b> | Nobody yet", "Plates | Nobody yet"]);
    expect(must(current).q(".sf-picks b")).toBeNull();
    await pick("Plates");
    expect(picks()[1]).toBe("* Plates | You bring it");
    const x = must(current).q('[aria-label="Remove <b>Cake</b>"]'); act(() => x?.focus());
    await click(x); await drawn(); await drawn();
    expect(picks()).toEqual(["* Plates | You bring it"]);
    expect(document.activeElement?.className).toContain("sf-pick");
  });

  it("does not find in the team's field what was typed while trying it alone", async () => {
    await shares(BRING);
    const t = await open({ mine: [copy(BRING)] });
    type("Only for me");
    await click(t.ui.q(".sf-shared-row")); await settle(); await press("Open together");
    expect((t.ui.q(".sf-pick-ask input") as HTMLInputElement).value).toBe("");
  });

  it("lets a viewer look and not press, and says what waits when the connection is away", async () => {
    await shares(BRING);
    await puts({ "k/a": { what: "Cake", taken: true } });
    await open({ role: "viewer", mine: [copy(BRING)] });
    await click(must(current).q(".sf-shared-row")); await settle(); await press("Open together");
    expect(panel()).toContain("You can see this, but not change it. Your access is view only.");
    expect(picks()).toEqual(["Cake | Kim brings it"]);
    expect([must(current).qa("button.sf-pick").length, must(current).q(".sf-pick-ask"), button("Clear what the team put in…")]).toEqual([0, null, undefined]);
    current?.unmount();

    await open({ mine: [copy(BRING)] });
    await click(must(current).q(".sf-shared-row")); await settle(); await press("Open together");
    act(() => inside.offline("sam")); await drawn();
    expect(panel()).toContain("You are offline. What you do here goes to the team when you are back.");
    type("Forks"); await act(async () => { must(must(current).q(".sf-pick-ask")).dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); await drawn();
    expect(panel()).toContain("You are offline. Your changes wait for a connection.");
    expect(value.rows).toHaveLength(1);
    act(() => inside.online("sam")); await drawn();
    expect(panel()).not.toContain("offline");
    expect(value.rows).toHaveLength(2);
  });

  it("stops at once when the person turns their copy off, and takes a new script only when they do", async () => {
    await shares(`defineView({ title: "T", together: (team) => ({ say: "one " + team.all().length }) });`);
    const old = kim.views[0]?.source ?? "", t = await open({ mine: [copy(old)] });
    await click(t.ui.q(".sf-shared-row")); await settle(); await press("Open together");
    expect(panel()).toContain("one 0");
    await shares(old.replace("one", "two"));
    await puts({ "k/a": 1 });
    // Their own copy goes on, also over a value that a newer script wrote.
    expect(panel()).toContain("one 1");
    // Taking the new script turns it on at once, so that is offered only where it can be read.
    expect([button("Update my copy"), panel().includes("defineView")]).toEqual([undefined, false]);
    await press("Show the new version");
    expect(panel()).toContain(`say: "two "`);
    await press("Update my copy");
    await click(t.ui.q(".sf-shared-row")); await drawn(); await press("Open together");
    expect(panel()).toContain("two 1");
    await click(t.ui.q('button[role="switch"]')); await drawn();
    expect(panel()).not.toContain("two 1");
    expect(t.closed).toHaveBeenCalled();
    const redraws = vi.spyOn(t.session, "togetherOf");
    await puts({ "k/b": 1 });
    expect(redraws).not.toHaveBeenCalled();
  });

  it("closes when it is no longer shared, and does not open again by itself when it is shared anew", async () => {
    await shares();
    const t = await open({ mine: [copy(POLL)] });
    await click(t.ui.q(".sf-shared-row")); await settle(); await press("Open together");
    await act(async () => { await kim.stop(KIM); }); await drawn();
    expect([t.closed.mock.calls.length, panel().includes("That view is no longer shared")]).toEqual([1, true]);
    await shares(); await drawn();
    expect([t.openValue.mock.calls.length, panel().includes("defineView")]).toEqual([1, true]);
  });

  it("keeps an error to a few words", async () => {
    const src = `defineView({ title: "T", together: () => { throw new Error("x".repeat(1e6)); } });`;
    await shares(src);
    const t = await open({ mine: [copy(src)] });
    await click(t.ui.q(".sf-shared-row")); await settle(); await press("Open together");
    expect(t.ui.q(".sf-error")?.textContent?.length).toBeLessThan(400);
  });

  it("says that a view failed without turning it off, and draws again when the value changes", async () => {
    const src = `defineView({ title: "T", together: (team) => ({ say: "n " + team.all()[0].value.n.toFixed(0) }) });`;
    await shares(src);
    await puts({ "k/a": { n: "x" } });
    const t = await open({ mine: [copy(src)] });
    await click(t.ui.q(".sf-shared-row")); await settle(); await press("Open together");
    expect(panel()).toContain("This view failed:");
    await puts({ "k/a": { n: 4 } });
    expect(panel()).toContain("n 4");
    expect(t.session.listTools()[0]?.enabled).toBe(true);
  });

  it("draws a flood of changes a few times, not once for each", async () => {
    const calls = vi.fn();
    await shares();
    const t = await open({ mine: [copy(POLL)] }), real = must(t.session.togetherOf("shared"))();
    vi.spyOn(t.session, "togetherOf").mockReturnValue(() => ({ ...real, together: calls.mockImplementation(real.together) }));
    await click(t.ui.q(".sf-shared-row")); await settle(); await press("Open together");
    calls.mockClear();
    await act(async () => { for (let i = 0; i < 200; i++) inside.plant(`k/f${i}`, { v: 1, value: i, by: "M", made: i }); });
    await drawn();
    expect(calls.mock.calls.length).toBeGreaterThan(0);
    expect(calls.mock.calls.length).toBeLessThan(5);
  });
});

describe("clearing what the team put in", () => {
  it("happens also when an older Moldable shared the view again and left out that it is used together", async () => {
    await shares();
    await puts({ "m/usr_kim": "Friday" });
    await act(async () => { net.entries.set(KIM, { ...must(net.entries.get(KIM)), value: { v: 1, title: "Together", about: "", source: POLL, by: "Kim" } }); });
    await open({ role: "owner", mine: [copy(POLL)] });
    await click(must(current).q(".sf-shared-row")); await settle();
    expect(button("Open together")).toBeUndefined();
    await press("Stop sharing…"); await press("Stop sharing");
    expect([kim.views, inside.live()]).toEqual([[], {}]);
  });

  it("is for its author and who looks after the team, after a word about what goes", async () => {
    await shares();
    await puts({ "k/a": 1, "m/usr_kim": "Friday" });
    await open({ mine: [copy(POLL)] });
    await click(must(current).q(".sf-shared-row")); await settle(); await press("Open together");
    expect(button("Clear what the team put in…")).toBeUndefined();
    current?.unmount();
    await open({ role: "owner", mine: [copy(POLL)] });
    await click(must(current).q(".sf-shared-row")); await settle(); await press("Open together");
    await press("Clear what the team put in…");
    expect(dialog().textContent).toContain("All 2 entries in “Together” will be gone for everyone in Design, and cannot be brought back. The view itself stays shared.");
    expect(value.size).toBe(2);
    await press("Clear for everyone");
    expect([inside.live(), kim.views.length]).toEqual([{}, 1]);
    expect(button("Clear what the team put in…")).toBeUndefined();
  });

  it("happens when the view is no longer shared, or it stays shared", async () => {
    await shares();
    await puts({ "m/usr_kim": "Friday" });
    const refuse = async () => { throw new Error("no"); };
    await open({ role: "owner", mine: [copy(POLL)], over: { openValue: refuse } });
    await click(must(current).q(".sf-shared-row")); await settle();
    await press("Stop sharing…");
    expect(dialog().textContent).toContain("What people put in it is cleared.");
    await press("Stop sharing");
    expect(panel()).toContain("so it is still shared");
    expect([kim.views.length, value.size]).toEqual([1, 1]);
    current?.unmount();
    await open({ role: "owner", mine: [copy(POLL)] });
    await click(must(current).q(".sf-shared-row")); await settle();
    await press("Stop sharing…"); await press("Stop sharing");
    expect([kim.views, inside.live()]).toEqual([[], {}]);
  });
});
