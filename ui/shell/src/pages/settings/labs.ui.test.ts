// @vitest-environment happy-dom
// Settings › Labs as a page: every lab has a row, the rows read and write the right switch, and a failed save is said
// on the row while the switch stays where the host has it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api, HostError } from "../../api/client";
import { BUILDER_APP, CANVAS_APP, CREATIVE_APP, LABS, PORTAL_APP, SYSMON_APP, TERMINAL_APP, resetLabsForTest, type LabId } from "../../state/labs";
import { labTold } from "../../state/labsTold";
import { LAB_SHELVES, labShelves } from "../../state/labShelves";
import { labShort } from "../../state/labShort";
import { apps, boot } from "../../state/store";
import { recentUpdates, refreshUpdates, startUpdate, updateOffers } from "../../state/updates";
import { Labs, labRowId, openLabGroups } from "./Labs";
import { labWords } from "./labWords";
import { labGroupId, labGroups } from "./labsGroups";
import { focusSetting, focusSettingSoon } from "./SettingsUi";

// The update flow itself (review dialog, probation, molt) has its own tests; here it only has to land or not.
vi.mock("../../state/updates", async (real) => ({
  ...(await real<typeof import("../../state/updates")>()),
  refreshUpdates: vi.fn(async () => {}),
  startUpdate: vi.fn(async () => "updated" as const),
}));

let root: HTMLElement;
let core: Record<string, unknown>;
let perApp: Record<string, Record<string, unknown>>;
const props = { navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() };

const app = (id: string, enabled = true) => ({ id, version: "1", manifest: { name: id }, enabled }) as never;
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); }); };
const mount = async () => { act(() => render(h(Labs, props), root)); await settle(); };
/** The thing a check needs, or a failure that names it. */
function must<T>(found: T | null | undefined, what: string): T {
  if (found == null) throw new Error(`missing: ${what}`);
  return found;
}
const row = (id: LabId) => must(root.querySelector<HTMLElement>(`[data-setting="${labRowId(id)}"]`), `the row of ${id}`);
const toggle = (id: LabId) => must(row(id).querySelector<HTMLButtonElement>('[role="switch"]'), `the switch of ${id}`);
const labOf = (id: LabId) => must(LABS.find((l) => l.id === id), id);
const press = async (id: LabId) => { act(() => toggle(id).click()); await settle(); };

const fold = (place: string) => must(root.querySelector<HTMLDetailsElement>(`details[data-setting="${labGroupId(place)}"]`), `the group ${place}`);
const open = async (place: string) => { act(() => { const d = fold(place); d.open = true; d.dispatchEvent(new Event("toggle")); }); await settle(); };
const chip = (name: string) => must([...root.querySelectorAll<HTMLButtonElement>("button.mini-chip")].find((b) => b.textContent?.startsWith(name)), `the filter ${name}`);
const find = () => must(root.querySelector<HTMLInputElement>('input[aria-label="Find a switch"]'), "the find field");
const type = async (text: string) => { act(() => { find().value = text; find().dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
/** The lab rows on the page now, in order. */
const shown = () => [...root.querySelectorAll<HTMLElement>('.set-row[data-setting^="lab-"]')].map((r) => r.dataset.setting);

beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  core = {};
  perApp = { [TERMINAL_APP]: {}, [SYSMON_APP]: {} };
  apps.value = [app(TERMINAL_APP), app(SYSMON_APP)];
  boot.value = { state: "ready" };
  props.toast.mockClear();
  localStorage.clear(); localStorage.setItem("mini.labs.view", "list");
  vi.spyOn(api, "coreSettings").mockImplementation(async () => structuredClone(core));
  vi.spyOn(api, "saveCoreSettings").mockImplementation(async (s: Record<string, unknown>) => { Object.assign(core, s); return {} as never; });
  vi.spyOn(api, "settings").mockImplementation(async (id: string) => { if (!perApp[id]) throw new Error("no such app"); return { ...perApp[id] }; });
  vi.spyOn(api, "saveSettings").mockImplementation(async (id: string, s: Record<string, unknown>) => { Object.assign(perApp[id] ?? {}, s); return {} as never; });
});
afterEach(() => { act(() => render(null, root)); root.remove(); apps.value = []; boot.value = { state: "loading" }; resetLabsForTest(); openLabGroups.value = new Set(); vi.restoreAllMocks(); });

describe("Settings › Advanced › Labs", () => {
  it("opens as a short list of groups, all closed, with every lab once under its app or its part of Mini", async () => {
    await mount();
    const { parts, apps: appGroups } = labGroups();
    expect([...root.querySelectorAll(".set-group-head .t")].map((t) => t.textContent)).toEqual(["Good ones to try first", "Sets", "Turned on", "Parts of Mini", "Mini apps"]);
    // Simple first: the groups themselves wait under one fold.
    const every = must(root.querySelector<HTMLDetailsElement>('details[data-more="labs-all"]'), "All experiments");
    expect(every.open).toBe(false);
    expect(every.querySelector("summary")?.textContent).toBe("All experiments");
    const folds = [...root.querySelectorAll<HTMLDetailsElement>("details.lab-group")];
    expect(folds.every((d) => !d.open)).toBe(true);
    // The apps that are here come first; the rest wait together under one more fold.
    const here = appGroups.filter((g) => perApp[g.place]), away = appGroups.filter((g) => !perApp[g.place]);
    expect(folds.map((d) => d.dataset.setting)).toEqual([...parts, ...here, ...away].map((g) => labGroupId(g.place)));
    for (const g of [...parts, ...appGroups]) {
      const d = fold(g.place);
      expect(d.querySelector(".lab-name")?.textContent).toBe(g.name);
      expect([...d.querySelectorAll<HTMLElement>('[data-setting^="lab-"]')].map((r) => r.dataset.setting), g.name).toEqual(labShelves(g.place, g.labs).flatMap((s) => s.labs.map((l) => labRowId(l.id))));
    }
    // A long group names its parts; a short one is a plain list.
    expect([...fold(CANVAS_APP).querySelectorAll("h4")].map((x) => x.textContent)).toContain("People on a board");
    const short = must([...parts, ...here].find((g) => !LAB_SHELVES[g.place]), "a short group");
    expect(fold(short.place).querySelector("h4")).toBeNull();
    const more = must(root.querySelector<HTMLDetailsElement>('details[data-more="labs-away"]'), "the apps that are not here");
    expect(more.open).toBe(false);
    expect(more.querySelectorAll("details.lab-group")).toHaveLength(away.length);
    expect(more.querySelector("summary")?.textContent).toBe(`${away.length} apps that are not installed`);
    // Why the switches are off is said once in a group, with a way to put it right, and not again on each row.
    for (const g of away) {
      expect(fold(g.place).textContent?.match(/not installed/g), g.name).toHaveLength(1);
      expect(must([...fold(g.place).querySelectorAll("button")].find((b) => b.textContent === "Open Library"), g.name)).toBeDefined();
    }
  });

  it("shows what is turned on in sight, the person's own first, and a link to any lab opens the folds around its row", async () => {
    core = { "labs.tape": true };
    await mount();
    const card = () => must(root.querySelector<HTMLElement>('[data-setting="labs-on"]'), "Turned on");
    expect(card().closest("details")).toBeNull();
    const first = () => must(card().querySelector<HTMLElement>(".set-row"), "the first row");
    expect(first().querySelector(".ti")?.textContent).toContain(labOf("tape").name);
    // Turned off there, it stays for the visit so it can be turned back on.
    act(() => must(first().querySelector<HTMLButtonElement>('[role="switch"]'), "its switch").click());
    await settle();
    expect(core["labs.tape"]).toBe(false);
    expect(card().textContent).toContain(labOf("tape").name);
    const every = must(root.querySelector<HTMLDetailsElement>('details[data-more="labs-all"]'), "All experiments");
    expect(every.open).toBe(false);
    act(() => { expect(focusSetting(labRowId("pond"), root)).toBe(true); });
    await settle();
    expect(every.open).toBe(true);
    expect(fold(SYSMON_APP).open).toBe(true);
  });

  it("says on each group how many of its switches are on, as they are turned", async () => {
    await mount();
    const count = (place: string) => fold(place).querySelector(".lab-count")?.textContent;
    expect(count("history")).toMatch(/^\d+ switches$/);
    expect(count(SYSMON_APP)).toBe("1 switch");
    await press("pond");
    expect(count(SYSMON_APP)).toBe("1 of 1 on");
    await press("tape");
    expect(count("history")).toMatch(/^1 of \d+ on$/);
  });

  it("keeps a group open when the person comes back to the page", async () => {
    await mount();
    await open(TERMINAL_APP);
    act(() => render(null, root));
    await mount();
    expect(fold(TERMINAL_APP).open).toBe(true);
    expect(fold(SYSMON_APP).open).toBe(false);
  });

  it("finds a switch by its name, by an older word for it, or by its app, and Escape brings the groups back", async () => {
    await mount();
    await type("co-pilot");
    expect(shown()[0]).toBe(labRowId("copilot"));
    expect(root.querySelector("details.lab-group")).toBeNull();
    expect(root.querySelector('[role="status"]')?.textContent).toMatch(/^\d+ switch(es)? shown$/);
    await type("stones");
    expect(shown()).toContain(labRowId("cairn"));
    await type("system monitor");
    expect(shown()).toContain(labRowId("pond"));
    // A switch found this way is the same switch.
    await press("pond");
    expect(perApp[SYSMON_APP]).toEqual({ labsPond: true });
    act(() => { find().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await settle();
    expect(find().value).toBe("");
    expect(shown()).toHaveLength(LABS.length);
  });

  it("offers three easy labs to a person who has not moved a switch, for that visit, and never to one who has", async () => {
    const card = () => [...root.querySelectorAll<HTMLElement>(".set-group")].find((g) => g.querySelector(".t")?.textContent === "Good ones to try first");
    await mount();
    const names = () => [...(card()?.querySelectorAll<HTMLElement>(".ti") ?? [])].map((t) => t.firstChild?.textContent);
    // Canvas and Builder are not here, so their labs are not offered.
    expect(names()).toEqual(["tabcards", "pair", "termdrop"].map((id) => labOf(id as LabId).name));
    expect(card()?.querySelector('[data-setting]')).toBeNull(); // a link still goes to the lab's own group
    act(() => must(card()?.querySelector<HTMLButtonElement>('[role="switch"]'), "the first switch").click());
    await settle();
    expect(core["labs.tabcards"]).toBe(true);
    expect(toggle("tabcards").getAttribute("aria-checked")).toBe("true");
    expect(names()).toHaveLength(3);
    act(() => render(null, root));
    await mount();
    expect(card()).toBeUndefined();
  });

  it("says that Mini comes with a lab on when the person turned it off", async () => {
    core = { "labs.kin": false };
    await mount();
    expect(row("kin").querySelector(".su")?.textContent).toBe(`Off. Mini comes with this on. Where: ${labTold(labOf("kin")).where}.`);
  });

  describe("the tools that come with No-code view", () => {
    const TOOLS: LabId[] = ["pointat", "words", "look", "compare", "ideas", "lineup", "askabout"];
    const states = () => Object.fromEntries(TOOLS.map((id) => [id, toggle(id).getAttribute("aria-checked")]));
    const all = (v: string) => Object.fromEntries(TOOLS.map((id) => [id, v]));
    const key = (id: LabId) => labOf(id).switch.key;
    // As the host answers: No-code view has its manifest default, and a tool nobody has switched reads as null.
    beforeEach(() => { perApp[BUILDER_APP] = { labsNoCode: true, ...Object.fromEntries(TOOLS.map((id) => [key(id), null])) }; apps.value = [...apps.value, app(BUILDER_APP)]; });

    it("are the ones Builder turns on with it, and each says why it is on", async () => {
      expect(LABS.filter((l) => l.comesWith === "nocode").map((l) => l.id).sort()).toEqual([...TOOLS].sort());
      await mount();
      expect(states()).toEqual(all("true"));
      expect(row("words").textContent).toContain("On with No-code view.");
    });

    it("go off and on with No-code view, and a tool the person switched keeps their choice", async () => {
      await mount();
      await press("compare");
      expect(perApp[BUILDER_APP]?.labsCompare).toBe(false);
      expect(states()).toEqual({ ...all("true"), compare: "false" });
      expect(row("compare").textContent).toContain("Off. No-code view comes with this on.");
      await press("nocode");
      expect(states()).toEqual(all("false"));
      await press("words");
      expect(states()).toEqual({ ...all("false"), words: "true" });
      expect(row("words").textContent).not.toContain("On with No-code view.");
      await press("nocode");
      expect(states()).toEqual({ ...all("true"), compare: "false" });
    });

    it("are not counted as moved while they only follow it, and Put them back lets a switched one follow again, with Undo", async () => {
      await mount();
      act(() => chip("Turned on").click()); await settle();
      expect(root.querySelector(".lab-back")).toBeNull();
      await press("look");
      expect(root.querySelector(".lab-back")?.textContent).toContain("1 switch is");
      act(() => must(root.querySelector<HTMLButtonElement>(".lab-back button"), "Put them back").click()); await settle();
      expect(perApp[BUILDER_APP]?.labsLook).toBeNull();
      expect(states()).toEqual(all("true"));
      const undo = must(props.toast.mock.calls.at(-1)?.[1] as { run: () => void } | undefined, "Undo");
      act(() => undo.run()); await settle();
      expect(perApp[BUILDER_APP]?.labsLook).toBe(false);
      expect(toggle("look").getAttribute("aria-checked")).toBe("false");
    });

    it("are not offered as ones to try while they are on", async () => {
      await mount();
      const titles = () => [...must(root.querySelector(".set-group"), "the first group").querySelectorAll(".set-row")].map((r) => r.textContent ?? "").join("|");
      expect(root.textContent).toContain("Good ones to try first");
      expect(titles()).not.toContain(labOf("words").name);
    });
  });

  it("offers to open the app a lab was turned on in, and only when it is turned on", async () => {
    await mount();
    await press("copilot");
    const action = must(props.toast.mock.lastCall?.[1] as { label: string; run: () => void } | undefined, "the toast's button");
    expect(action.label).toBe("Open Terminal");
    action.run();
    expect(props.openApp).toHaveBeenCalledWith(TERMINAL_APP);
    await press("copilot");
    expect(props.toast.mock.lastCall).toEqual([`${labOf("copilot").name} is off.`]);
  });

  it("puts every moved switch back at once, says so once, and one Undo brings them all back", async () => {
    core = { "labs.kin": false, "labs.paper": true };
    perApp[SYSMON_APP] = { labsPond: true };
    await mount();
    expect(root.querySelector(".lab-back")).toBeNull();
    act(() => chip("Turned on").click());
    await settle();
    expect(root.querySelector(".lab-back")?.textContent).toContain("3 switches are not how Mini came.");
    act(() => must(root.querySelector<HTMLButtonElement>(".lab-back button"), "Put them back").click());
    await settle(); await settle();
    expect(core).toMatchObject({ "labs.kin": true, "labs.paper": false });
    expect(perApp[SYSMON_APP]).toEqual({ labsPond: false });
    expect(props.toast).toHaveBeenCalledTimes(1);
    expect(props.toast.mock.lastCall?.[0]).toBe("3 switches are back to how they came.");
    expect(root.querySelector(".lab-back")).toBeNull();
    const undo = props.toast.mock.lastCall?.[1] as { run: () => void } | undefined;
    act(() => must(undo, "Undo").run());
    await settle(); await settle();
    expect(core).toMatchObject({ "labs.kin": false, "labs.paper": true });
    expect(perApp[SYSMON_APP]).toEqual({ labsPond: true });
    expect(toggle("pond").getAttribute("aria-checked")).toBe("true");
  });

  it("turns off everything the person turned on, not what Mini came with, says so once, and Undo brings it back", async () => {
    core = { "labs.kin": false, "labs.paper": true };
    perApp[SYSMON_APP] = { labsPond: true };
    await mount();
    const card = () => must(root.querySelector<HTMLElement>('[data-setting="labs-on"]'), "Turned on");
    const button = () => [...card().querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Turn all off");
    expect(card().querySelector(".lab-off")?.textContent).toContain("You turned on 2 of these.");
    const all = must(button(), "Turn all off");
    all.focus();
    act(() => all.click());
    await vi.waitFor(() => expect(props.toast).toHaveBeenCalledTimes(1));
    await settle();
    expect(props.toast.mock.lastCall?.[0]).toBe("2 switches are off.");
    // One the person turned off, and the ones Mini comes with, stay as they are.
    expect(core).toMatchObject({ "labs.kin": false, "labs.paper": false });
    expect(Object.keys(core).sort()).toEqual(["labs.kin", "labs.paper"]);
    expect(perApp[SYSMON_APP]).toEqual({ labsPond: false });
    expect(button()).toBeUndefined();
    expect(document.activeElement?.getAttribute("role")).toBe("switch");
    act(() => must(props.toast.mock.lastCall?.[1] as { run: () => void } | undefined, "Undo").run());
    await vi.waitFor(() => expect(core).toMatchObject({ "labs.kin": false, "labs.paper": true }));
    await vi.waitFor(() => expect(perApp[SYSMON_APP]).toEqual({ labsPond: true }));
  });

  it("leaves a switch that could not be put back where it was, says why on its row, and counts only the rest", async () => {
    core = { "labs.paper": true };
    perApp[SYSMON_APP] = { labsPond: true };
    vi.mocked(api.saveSettings).mockRejectedValue(new TypeError("Failed to fetch"));
    await mount();
    act(() => chip("Turned on").click());
    await settle();
    act(() => must(root.querySelector<HTMLButtonElement>(".lab-back button"), "Put them back").click());
    await settle(); await settle();
    expect(props.toast.mock.lastCall?.[0]).toBe(`${labOf("paper").name} is back to how it came. 1 switch could not be put back.`);
    expect(row("pond").querySelector('[role="alert"]')?.textContent).toContain("is still on");
    expect(toggle("pond").getAttribute("aria-checked")).toBe("true");
  });

  it("brings the row of a default-on switch that could not be put back into sight, and says so when none could", async () => {
    core = { "labs.kin": false, "labs.paper": true };
    await mount();
    vi.mocked(api.saveCoreSettings).mockRejectedValue(new TypeError("Failed to fetch"));
    act(() => chip("Turned on").click());
    await settle();
    expect(shown()).not.toContain(labRowId("kin"));
    act(() => must(root.querySelector<HTMLButtonElement>(".lab-back button"), "Put them back").click());
    await settle(); await settle();
    expect(props.toast.mock.calls).toEqual([["2 switches could not be put back."]]);
    expect(row("kin").querySelector('[role="alert"]')?.textContent).toContain("is still off");
  });

  it("puts back once however often the button is pressed, and hands the keyboard to the filter when the button goes", async () => {
    core = { "labs.kin": false, "labs.paper": true, "labs.tape": true };
    await mount();
    act(() => chip("Turned on").click());
    await settle();
    const back = must(root.querySelector<HTMLButtonElement>(".lab-back button"), "Put them back");
    back.focus();
    act(() => back.click());
    for (let i = 0; i < 4; i++) { await act(async () => { await Promise.resolve(); }); if (back.isConnected) act(() => back.click()); }
    await settle(); await settle();
    expect(props.toast.mock.calls.map((c) => c[0])).toEqual(["3 switches are back to how they came."]);
    expect(api.saveCoreSettings).toHaveBeenCalledTimes(3);
    expect(document.activeElement).toBe(chip("Turned on"));
  });

  it("shows what Undo did when the person left Labs and came back before pressing it", async () => {
    core = { "labs.paper": true };
    await mount();
    act(() => chip("Turned on").click());
    await settle();
    act(() => must(root.querySelector<HTMLButtonElement>(".lab-back button"), "Put it back").click());
    await settle(); await settle();
    const undo = props.toast.mock.lastCall?.[1] as { run: () => void } | undefined;
    act(() => render(null, root));
    await mount();
    expect(toggle("paper").getAttribute("aria-checked")).toBe("false");
    act(() => must(undo, "Undo").run());
    await settle(); await settle();
    expect(core).toMatchObject({ "labs.paper": true });
    expect(toggle("paper").getAttribute("aria-checked")).toBe("true");
  });

  it("gives a searched-for switch the keyboard once it can be used, unless the person has moved on", async () => {
    let answer: () => void = () => undefined;
    vi.mocked(api.coreSettings).mockImplementation(() => new Promise((done) => { answer = () => done({}); }));
    const field = document.body.appendChild(document.createElement("input"));
    const wait = () => act(async () => { await new Promise((done) => setTimeout(done, 40)); });
    for (const movesOn of [false, true]) {
      field.focus();
      await mount();
      const stop = focusSettingSoon(labRowId("paper"), root, { every: 5, focus: true, tries: 400 });
      await wait();
      expect(toggle("paper").disabled).toBe(true);
      expect(document.activeElement).toBe(field);
      if (movesOn) field.dispatchEvent(new KeyboardEvent("keydown", { key: "t", bubbles: true }));
      answer();
      await wait(); await wait();
      expect(document.activeElement).toBe(movesOn ? field : toggle("paper"));
      stop();
      act(() => render(null, root));
    }
    field.remove();
  });

  it("says on the row that was pressed why the lab it waits on could not be turned on", async () => {
    core = { "labs.fork": true };
    await mount();
    act(() => chip("Turned on").click());
    await settle();
    vi.mocked(api.saveCoreSettings).mockRejectedValue(new TypeError("Failed to fetch"));
    act(() => must(row("fork").querySelector<HTMLButtonElement>(".lab-update button"), "Turn on Tape too").click());
    await settle();
    expect(root.querySelector(`[data-setting="${labRowId("tape")}"]`)).toBeNull();
    expect(row("fork").querySelector('[role="alert"]')?.textContent).toContain(`${labOf("tape").name} is still off.`);
  });

  it("still says why a save failed when the person left Labs and came back while it ran, and not on the visit after", async () => {
    let fail: () => void = () => undefined;
    vi.mocked(api.saveCoreSettings).mockImplementationOnce(() => new Promise((_, no) => { fail = () => no(new TypeError("Failed to fetch")); }));
    await mount();
    await press("paper");
    act(() => render(null, root));
    await mount();
    fail();
    await settle(); await settle();
    expect(row("paper").querySelector('[role="alert"]')?.textContent).toContain("is still off");
    act(() => render(null, root));
    await mount();
    expect(row("paper").querySelector('[role="alert"]')).toBeNull();
  });

  it("puts a searched-for keyboard on the row's own switch, not on a button before it", async () => {
    core = { "labs.fork": true };
    await mount();
    const stop = focusSettingSoon(labRowId("fork"), root, { focus: true });
    await act(async () => { await new Promise((done) => setTimeout(done, 20)); });
    expect(document.activeElement).toBe(toggle("fork"));
    stop();
  });

  it("marks labs that came with a newer Mini as new, on their group and behind one filter, and nothing on a first visit", async () => {
    await mount();
    expect([...root.querySelectorAll("button.mini-chip")].map((b) => b.textContent)).not.toContain("New1");
    act(() => render(null, root));
    const kept = JSON.parse(localStorage.getItem("mini.labs.firstSeen") ?? "{}") as Record<string, number>;
    delete kept.pond;
    localStorage.setItem("mini.labs.firstSeen", JSON.stringify(kept));
    await mount();
    expect(fold(SYSMON_APP).querySelector(".lab-count")?.textContent).toBe("1 new · 1 switch");
    act(() => chip("New").click());
    await settle();
    expect(shown()).toEqual([labRowId("pond")]);
  });

  it("says when nothing matches, and one press shows every group again", async () => {
    await mount();
    await type("zzzz");
    expect(root.textContent).toContain('No switches match "zzzz".');
    act(() => must([...root.querySelectorAll("button")].find((b) => b.textContent === "Show every group"), "the way back").click());
    await settle();
    expect(shown()).toHaveLength(LABS.length);
  });

  it("shows only the switches that are on, and keeps one in sight after it is turned off", async () => {
    await mount();
    // An app's own switch counts only while that app is here to hold it.
    const on = LABS.filter((l) => l.defaultOn && (l.switch.kind === "core" || perApp[l.switch.app])).map((l) => labRowId(l.id));
    expect(chip("Turned on").querySelector(".mini-chip-n")?.textContent).toBe(String(on.length));
    act(() => chip("Turned on").click());
    await settle();
    expect(chip("Turned on").getAttribute("aria-pressed")).toBe("true");
    expect(shown().sort()).toEqual([...on].sort());
    await press("kin");
    expect(toggle("kin").getAttribute("aria-checked")).toBe("false");
    expect(shown()).toContain(labRowId("kin"));
    expect(chip("Turned on").querySelector(".mini-chip-n")?.textContent).toBe(String(on.length - 1));
    act(() => chip("Turned on").click());
    await settle();
    expect(shown()).toHaveLength(LABS.length);
  });

  it("a link to a switch or a group opens what it is folded in, even while the find field hides it", async () => {
    await mount();
    let stop = focusSettingSoon(labRowId("policyread"), root, { every: 5 });
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    stop();
    expect(fold(PORTAL_APP).open).toBe(true);
    expect(root.querySelector<HTMLDetailsElement>('details[data-more="labs-away"]')?.open).toBe(true);
    await type("co-pilot");
    expect(shown()).not.toContain(labRowId("kin"));
    stop = focusSettingSoon(labRowId("kin"), root, { every: 5 });
    await new Promise((r) => setTimeout(r, 100)); // not inside act: the page has to draw between two looks
    stop();
    expect(find().value).toBe("");
    expect(fold("sidebar").open).toBe(true);
    await type(labOf("pond").name); // the group shows, but only the part of it that matches
    stop = focusSettingSoon(labGroupId(SYSMON_APP), root, { every: 5 });
    await new Promise((r) => setTimeout(r, 100));
    stop();
    expect(find().value).toBe("");
    expect(fold(SYSMON_APP).open).toBe(true);
  });

  it("gives every lab a row with its name, where it lives, a named switch and its sentence one press away", async () => {
    await mount();
    expect(root.querySelectorAll('[data-setting^="lab-"]')).toHaveLength(LABS.length);
    for (const lab of LABS) {
      const r = row(lab.id);
      expect(r.querySelector(".ti")?.textContent, lab.id).toContain(lab.name);
      expect(r.querySelector(".su")?.textContent, lab.id).toContain(`Where: ${labWords(labTold(lab).where)}.`);
      expect(toggle(lab.id).getAttribute("aria-label"), lab.id).toBe(lab.name);
    }
    // What it does is on the row in one plain line; the whole sentence waits behind the "?".
    for (const lab of LABS) expect(row(lab.id).querySelector(".wh")?.textContent, lab.id).toBe(labShort(lab));
    const pond = labOf("pond");
    expect(root.textContent).not.toContain(labTold(pond).sentence);
    const about = row("pond").querySelector<HTMLButtonElement>(`[aria-label="About ${pond.name}"]`) as HTMLButtonElement;
    act(() => about.click());
    expect(about.getAttribute("aria-expanded")).toBe("true");
    expect(root.querySelector('[role="tooltip"]')?.textContent).toBe(labTold(pond).sentence);
  });

  it("shows default-on labs on and the rest off when nothing has been saved, with one read per source", async () => {
    await mount();
    for (const lab of LABS.filter((l) => l.switch.kind === "core" || perApp[l.switch.app])) {
      expect(toggle(lab.id).getAttribute("aria-checked"), lab.id).toBe(lab.defaultOn ? "true" : "false");
      expect(row(lab.id).querySelector(".su")?.textContent, lab.id).toMatch(lab.defaultOn ? /^On by default\. Where: / : /^Where: /);
    }
    expect(api.settings).toHaveBeenCalledTimes(2); // once per installed app that owns a lab, not once per lab
  });

  it("says which app a lab needs, and keeps its switch off and disabled, when that app is not installed or is turned off", async () => {
    apps.value = [app(TERMINAL_APP), app(SYSMON_APP, false)];
    perApp[SYSMON_APP] = { labsPond: true };
    await mount();
    expect(fold(PORTAL_APP).textContent).toContain("Portal is not installedInstall it from the Library to use these switches.");
    expect(row("policyread").querySelector(".su")?.textContent).toMatch(/^Where: /);
    expect(fold(SYSMON_APP).textContent).toContain("System Monitor is turned offTurn it on in the Library to use this switch.");
    expect(root.querySelector('details[data-more="labs-away"] > summary')?.textContent).toMatch(/^\d+ apps that are not installed or turned off$/);
    await type("pond");
    expect(root.textContent).toContain("System Monitor is turned off, so this cannot be turned on yet.");
    await type("");
    for (const id of ["policyread", "pond"] as const) {
      expect(toggle(id).disabled).toBe(true);
      expect(toggle(id).getAttribute("aria-checked")).toBe("false");
    }
    expect(api.settings).not.toHaveBeenCalledWith(PORTAL_APP);
    expect(api.settings).toHaveBeenCalledExactlyOnceWith(TERMINAL_APP);
    expect(toggle("copilot").disabled).toBe(false);
    await press("pond");
    expect(api.saveSettings).not.toHaveBeenCalled();
    expect(api.saveCoreSettings).not.toHaveBeenCalled();

    act(() => { apps.value = [app(TERMINAL_APP), app(SYSMON_APP)]; });
    await settle();
    expect(row("pond").querySelector(".su")?.textContent).toMatch(/^Where: /);
    expect(toggle("pond").disabled).toBe(false);
    expect(toggle("pond").getAttribute("aria-checked")).toBe("true");
    expect(vi.mocked(api.settings).mock.calls.filter(([id]) => id === SYSMON_APP)).toHaveLength(1);
    expect(api.saveSettings).not.toHaveBeenCalled();
  });

  it("treats an empty app list as nothing installed once the shell has loaded it", async () => {
    apps.value = [];
    await mount();
    expect(toggle("copilot").disabled).toBe(true);
    expect(fold(TERMINAL_APP).textContent).toContain("Terminal is not installed");
    expect(toggle("kin").disabled).toBe(false);
  });

  it("explains when in-place changes are waiting on pointing without losing the saved switch", async () => {
    core = { "labs.point": false, "labs.pointlive": true };
    await mount();
    const note = () => row("pointlive").querySelector(".su")?.textContent;
    const warning = "Needs Change it by pointing on too, which is off, so it does nothing yet.";
    expect(note()).toContain(warning);
    expect(toggle("pointlive").getAttribute("aria-checked")).toBe("true");
    await press("point");
    expect(note()).not.toContain(warning);
    expect(toggle("pointlive").getAttribute("aria-checked")).toBe("true");
    expect(core["labs.pointlive"]).toBe(true);
  });

  it("offers to turn on the lab another one waits on, right there, once the waiting one is on", async () => {
    await mount();
    const offer = () => [...row("fork").querySelectorAll("button")].find((b) => b.textContent === `Turn on ${labOf("tape").name} too`);
    expect(offer()).toBeUndefined();
    await press("fork");
    must(offer(), "the offer").focus();
    act(() => must(offer(), "the offer").click());
    await settle();
    expect(document.activeElement).toBe(toggle("fork"));
    expect(core).toMatchObject({ "labs.fork": true, "labs.tape": true });
    expect(toggle("tape").getAttribute("aria-checked")).toBe("true");
    expect(offer()).toBeUndefined();
    expect(row("fork").querySelector(".su")?.textContent).toBe(`Where: ${labTold(labOf("fork")).where}.`);
  });

  it("says a lab waits only while neither of the two labs that would do is on", async () => {
    perApp[CANVAS_APP] = { labsFollow: true };
    apps.value = [app(CANVAS_APP)];
    await mount();
    expect(row("follow").querySelector(".su")?.textContent).toContain(`Needs ${labOf("edgemarks").name} on too`);
    await press("rollcall");
    expect(row("follow").querySelector(".su")?.textContent).toBe(`Where: ${labTold(labOf("follow")).where}.`);
  });

  it("offers the other app's switch when a lab waits on one, and says so instead when that app is not here", async () => {
    perApp[CREATIVE_APP] = { labsFanOut: true };
    apps.value = [app(CREATIVE_APP)];
    await mount();
    const text = () => row("fanoutcreative").querySelector(".su")?.textContent;
    expect(text()).toContain("Needs Fan out on too, which is in Builder, and Builder is not available here, so it does nothing yet.");
    expect(row("fanoutcreative").querySelector(".lab-update")).toBeNull();
    perApp[BUILDER_APP] = {};
    act(() => { apps.value = [app(CREATIVE_APP), app(BUILDER_APP)]; });
    await settle();
    act(() => must(row("fanoutcreative").querySelector<HTMLButtonElement>(".lab-update button"), "Turn on Fan out too").click());
    await settle();
    expect(perApp[BUILDER_APP]).toEqual({ labsFanOut: true });
    expect(text()).toBe(`Where: ${labTold(labOf("fanoutcreative")).where}.`);
  });

  it("turns a core lab on and off in core settings and says where to look", async () => {
    await mount();
    const paper = labOf("paper");
    await press("paper");
    expect(toggle("paper").getAttribute("aria-checked")).toBe("true");
    expect(props.toast).toHaveBeenLastCalledWith(`${paper.name} is on. Look in ${labTold(paper).where}.`);
    expect(JSON.stringify(core)).toContain("true");
    act(() => render(null, root));
    await mount(); // a fresh visit reads it back from the host
    expect(toggle("paper").getAttribute("aria-checked")).toBe("true");
    await press("paper");
    expect(toggle("paper").getAttribute("aria-checked")).toBe("false");
    expect(props.toast).toHaveBeenLastCalledWith(`${paper.name} is off.`);
  });

  it("turns an app lab on in that app's settings", async () => {
    await mount();
    await press("copilot");
    expect(api.saveSettings).toHaveBeenCalledWith(TERMINAL_APP, { labsCopilot: true });
    expect(toggle("copilot").getAttribute("aria-checked")).toBe("true");
  });

  it("lets a default-on lab be turned off and remembers it", async () => {
    await mount();
    expect(toggle("kin").getAttribute("aria-checked")).toBe("true");
    await press("kin");
    expect(toggle("kin").getAttribute("aria-checked")).toBe("false");
    act(() => render(null, root));
    await mount();
    expect(toggle("kin").getAttribute("aria-checked")).toBe("false");
  });

  it("keeps the switch where it was and says why on the row when the save fails", async () => {
    vi.spyOn(api, "saveSettings").mockRejectedValue(new TypeError("Failed to fetch"));
    await mount();
    await press("copilot");
    expect(toggle("copilot").getAttribute("aria-checked")).toBe("false");
    const alert = must(row("copilot").querySelector('[role="alert"]'), "the note on the row");
    expect(alert.textContent).toMatch(/^Finish commands as you type is still off\. \S/);
    expect(props.toast).not.toHaveBeenCalled();
    expect(root.querySelectorAll('[role="alert"]')).toHaveLength(1);
    // the next try clears it
    vi.spyOn(api, "saveSettings").mockImplementation(async (id: string, s: Record<string, unknown>) => { Object.assign(perApp[id] ?? {}, s); return {} as never; });
    await press("copilot");
    expect(root.querySelector('[role="alert"]')).toBeNull();
    expect(toggle("copilot").getAttribute("aria-checked")).toBe("true");
  });

  it("offers the app's update right on the row when the installed copy is too old for the lab, then turns the lab on", async () => {
    const tooOld = new HostError(400, { code: "invalid_input", message: "Unknown setting labsCopilot." });
    const save = vi.spyOn(api, "saveSettings").mockRejectedValueOnce(tooOld);
    updateOffers.value = { [TERMINAL_APP]: { appId: TERMINAL_APP, name: "Terminal", from: "1.0.0", to: "1.1.0", added: [], policy: "click", locked: false } };
    vi.mocked(startUpdate).mockImplementationOnce(async () => {
      recentUpdates.value = { ...recentUpdates.value, [TERMINAL_APP]: { to: "1.1.0", at: Date.now() + 1 } as never };
      return "updated";
    });
    try {
      await mount();
      await press("copilot");
      expect(refreshUpdates).toHaveBeenCalled();
      // Not an error: the row says what is needed and offers the fix there.
      expect(row("copilot").querySelector('[role="alert"]')).toBeNull();
      const note = must(row("copilot").querySelector('[role="status"]'), "the update note");
      expect(note.textContent).toContain("This needs Terminal 1.1.0. You have 1.0.0.");
      const button = must([...note.querySelectorAll("button")].find((b) => b.textContent === "Update Terminal"), "the update button");
      act(() => button.click());
      await settle();
      expect(startUpdate).toHaveBeenCalledWith(TERMINAL_APP, updateOffers.value[TERMINAL_APP]);
      expect(save).toHaveBeenLastCalledWith(TERMINAL_APP, { labsCopilot: true });
      expect(toggle("copilot").getAttribute("aria-checked")).toBe("true");
      expect(row("copilot").querySelector('[role="status"]')).toBeNull();
    } finally {
      updateOffers.value = {};
      recentUpdates.value = {};
    }
  });

  it("keeps the pressed switch enabled while it saves, so keyboard focus stays on it, and ignores a repeat on the same switch", async () => {
    let release: () => void = () => undefined;
    vi.spyOn(api, "saveSettings").mockImplementation((id: string, s: Record<string, unknown>) => new Promise((done) => { release = () => { Object.assign(perApp[id] ?? {}, s); done({} as never); }; }));
    await mount();
    toggle("copilot").focus();
    act(() => toggle("copilot").click());
    await settle();
    expect(toggle("copilot").disabled).toBe(false);
    expect(document.activeElement).toBe(toggle("copilot"));
    act(() => toggle("copilot").click());
    await settle();
    expect(api.saveSettings).toHaveBeenCalledTimes(1);
    release();
    await settle();
    expect(toggle("copilot").getAttribute("aria-checked")).toBe("true");
    expect(api.saveSettings).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(toggle("copilot"));
  });

  it("queues distinct presses, reading the latest nested labs object for each save", async () => {
    core = { labs: { kin: false } };
    let release!: () => void;
    vi.mocked(api.saveCoreSettings).mockImplementationOnce((s) => new Promise((done) => {
      release = () => { Object.assign(core, s); done({}); };
    }));
    await mount();
    await press("paper");
    await press("pointlive");
    await press("pointlive"); // already queued
    expect(api.saveCoreSettings).toHaveBeenCalledTimes(1);
    release();
    await settle();
    expect(api.saveCoreSettings).toHaveBeenCalledTimes(2);
    expect(core).toEqual({ labs: { kin: false, paper: true, pointlive: true } });
    expect(toggle("paper").getAttribute("aria-checked")).toBe("true");
    expect(toggle("pointlive").getAttribute("aria-checked")).toBe("true");
  });

  it.each(["disabled", "removed"])("skips a queued app save when its owner is %s, then saves the next row", async (change) => {
    let release: () => void = () => undefined;
    vi.mocked(api.saveSettings).mockImplementationOnce((id, patch) => new Promise((resolve) => {
      release = () => { Object.assign(perApp[id] ?? {}, patch); resolve({} as never); };
    }));
    await mount();
    await press("copilot");
    await press("pond");
    await press("paper");
    act(() => { apps.value = change === "disabled" ? [app(TERMINAL_APP), app(SYSMON_APP, false)] : [app(TERMINAL_APP)]; });
    await settle();
    expect(toggle("pond").disabled).toBe(true);
    release();
    await settle();
    expect(api.saveSettings).toHaveBeenCalledTimes(1);
    expect(perApp[SYSMON_APP]).toEqual({});
    expect(toggle("paper").getAttribute("aria-checked")).toBe("true");
    expect(props.toast).toHaveBeenCalledTimes(2);
    act(() => { apps.value = [app(TERMINAL_APP), app(SYSMON_APP)]; });
    await settle();
    await press("pond");
    expect(toggle("pond").getAttribute("aria-checked")).toBe("true");
  });

  it("still saves the next switch and leaves the error on the one that failed", async () => {
    let fail!: () => void;
    vi.mocked(api.saveSettings).mockImplementationOnce(() => new Promise((_, reject) => {
      fail = () => reject(new TypeError("Failed to fetch"));
    }));
    await mount();
    await press("copilot");
    await press("pond");
    expect(api.saveSettings).toHaveBeenCalledTimes(1);
    fail();
    await settle();
    expect(row("copilot").querySelector('[role="alert"]')?.textContent).toContain("is still off");
    expect(toggle("pond").getAttribute("aria-checked")).toBe("true");
    expect(props.toast).toHaveBeenCalledTimes(1);
  });

  it("says a switch could not be read, instead of showing it as off, when its app's settings fail to load", async () => {
    vi.spyOn(api, "settings").mockImplementation(async (id: string) => { if (id === SYSMON_APP) throw new TypeError("Failed to fetch"); return { ...perApp[id] }; });
    await mount();
    expect(row("pond").querySelector(".su")?.textContent).toContain("Mini could not read this switch.");
    expect(toggle("pond").disabled).toBe(true);
    expect(toggle("copilot").disabled).toBe(false);
    expect(toggle("kin").disabled).toBe(false);
  });
});
