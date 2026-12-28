// @vitest-environment happy-dom
// Settings › Labs, the sets (state/labSets.ts), by the Coding one: one press turns its switches the way a press on each would, one Undo puts them back, and a
// switch in the set and the same switch in its app's group are one.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api, HostError } from "../../api/client";
import { EDITOR_APP, FILES_APP, TERMINAL_APP, labById, type LabId } from "../../state/labs";
import { labTold } from "../../state/labsTold";
import { LAB_SETS, LAB_SET_WORDS } from "../../state/labSets";
import { labPaletteItems } from "../../frame/labsPalette";
import { apps, boot } from "../../state/store";
import { Labs, labRowId, openLabGroups } from "./Labs";
import { ROW_IDS, searchSettings } from "./search";

vi.mock("../../state/updates", async (real) => ({ ...(await real<typeof import("../../state/updates")>()), refreshUpdates: vi.fn(async () => {}) }));

vi.setConfig({ testTimeout: 30_000 }); // each test draws the whole page, every lab in it

let root: HTMLElement, perApp: Record<string, Record<string, unknown>>;
let refuse: (app: string, key: string) => Error | null;
const props = { navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() };
const app = (id: string) => ({ id, version: "1", manifest: { name: id }, enabled: true }) as never;
const settle = async () => { for (let i = 0; i < 40; i++) await act(async () => { await Promise.resolve(); }); };
const mount = async () => { act(() => render(h(Labs, props), root)); await settle(); };
function must<T>(found: T | null | undefined, what: string): T { if (found == null) throw new Error(`missing: ${what}`); return found; }
const coding = must(LAB_SETS.find((s) => s.id === "coding"), "the set");
const head = () => must(root.querySelector<HTMLElement>('[data-setting="labs-set-coding"]'), "the set's row");
const opener = () => must(head().querySelector<HTMLButtonElement>("button[aria-expanded]"), "its name");
const isOpen = () => opener().getAttribute("aria-expanded") === "true";
const inSet = () => { if (!isOpen()) act(() => opener().click()); return must(root.querySelector<HTMLElement>("#labs-set-coding-switches"), "its switches"); };
const button = (name: string) => [...head().querySelectorAll("button")].find((b) => b.textContent === name);
const press = async (name: string) => { act(() => must(button(name), name).click()); await settle(); };
const name = (id: LabId) => must(labById(id), id).name;
const switchOf = (where: ParentNode, id: LabId) => must(where.querySelector<HTMLButtonElement>(`[role="switch"][aria-label="${name(id)}"]`), id);
const keysOn = () => Object.values(perApp).flatMap((s) => Object.keys(s).filter((k) => s[k] === true)).sort();
const allKeys = coding.labs.map((id) => must(labById(id), id).switch.key).sort();

beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  perApp = { [TERMINAL_APP]: {}, [EDITOR_APP]: {}, [FILES_APP]: {} };
  refuse = () => null;
  apps.value = [app(TERMINAL_APP), app(EDITOR_APP), app(FILES_APP)];
  boot.value = { state: "ready" } as never;
  props.toast.mockClear(); localStorage.clear(); localStorage.setItem("mini.labs.view", "list"); openLabGroups.value = new Set();
  vi.spyOn(api, "coreSettings").mockResolvedValue({});
  vi.spyOn(api, "settings").mockImplementation(async (id) => structuredClone(must(perApp[id], id)));
  vi.spyOn(api, "saveSettings").mockImplementation(async (id, patch) => {
    const no = refuse(id, Object.keys(patch as object)[0] ?? "");
    if (no) throw no;
    Object.assign(must(perApp[id], id), patch); return {} as never;
  });
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });

it("holds twelve switches from three apps, in one row that says what they give and how many are on", async () => {
  perApp[EDITOR_APP] = { labsCommit: true, labsRun: true };
  await mount();
  expect(coding.labs).toHaveLength(12);
  expect(head().textContent).toContain(coding.gives);
  expect(head().textContent).toContain("2 of 12 on");
  expect(isOpen()).toBe(false);
  expect(inSet().querySelectorAll('[role="switch"]')).toHaveLength(12);
});

it("turns on what is off, says so once, and one Undo leaves the ones that were on", async () => {
  perApp[EDITOR_APP] = { labsCommit: true };
  await mount();
  await press("Turn on all");
  expect(keysOn()).toEqual(allKeys);
  expect(head().textContent).toContain("12 of 12 on");
  expect(button("Turn on all")).toBeUndefined();
  expect(props.toast).toHaveBeenCalledTimes(1);
  const [text, action] = must(props.toast.mock.lastCall, "a notice") as [string, { label: string; run: () => void }];
  expect([text, action.label]).toEqual(["Coding: 11 switches on.", "Undo"]);
  act(() => action.run()); await settle();
  expect(keysOn()).toEqual(["labsCommit"]);
  expect(head().textContent).toContain("1 of 12 on");
});

it("has one button: on while something is off, then off; one that is partly on is turned off from inside", async () => {
  perApp[TERMINAL_APP] = { labsScripts: true, labsAfterFail: true };
  await mount();
  const acts = () => [...head().querySelectorAll("button:not([aria-expanded])")].map((b) => b.textContent);
  expect(acts()).toEqual(["Turn on all"]);
  const back = must([...inSet().querySelectorAll("button")].find((b) => b.textContent === "Turn off all"), "the way back");
  act(() => back.click()); await settle();
  expect(keysOn()).toEqual([]);
  expect(inSet().textContent).not.toContain("Turn off all");
  await press("Turn on all");
  expect(acts()).toEqual(["Turn off all"]);
  await press("Turn off all");
  expect(keysOn()).toEqual([]);
});

it("is the same switch as in the app's own group, whichever is pressed", async () => {
  await mount();
  const own = () => must(root.querySelector(`[data-setting="${labRowId("runerrors")}"]`), "its own row");
  const mine = switchOf(inSet(), "runerrors");
  act(() => mine.click()); await settle();
  expect(switchOf(own(), "runerrors").getAttribute("aria-checked")).toBe("true");
  act(() => switchOf(own(), "runerrors").click()); await settle();
  expect(switchOf(inSet(), "runerrors").getAttribute("aria-checked")).toBe("false");
});

it("opens its switches when one could not be turned on, and says how many", async () => {
  refuse = (_, key) => (key === "labsGitMarks" ? new HostError(400, { code: "invalid_input", message: "Unknown setting labsGitMarks." } as never) : null);
  await mount();
  await press("Turn on all");
  expect(props.toast.mock.lastCall?.[0]).toBe("Coding: 11 switches on. 1 switch could not be turned on. Its row says why.");
  expect(isOpen()).toBe(true);
  expect(inSet().textContent).toContain("This needs a newer");
});

it("leaves out an app that is not here, and says which", async () => {
  apps.value = [app(TERMINAL_APP), app(EDITOR_APP)];
  await mount();
  expect(head().textContent).toContain("Some need Files, which is not available here.");
  await press("Turn on all");
  expect(keysOn()).toEqual(allKeys.filter((k) => k !== "labsGitMarks"));
  expect(button("Turn on all")).toBeUndefined();
});

it("names more than two apps that are not here as a list", async () => {
  apps.value = [];
  await mount();
  expect(head().textContent).toMatch(/Some need \w+, \w+ and \w+, which are not available here\./);
});

it("is found by \"coding\", in Settings search and in the page's own field", async () => {
  expect(searchSettings([{ value: "labs", label: "Labs", icon: "gear" }], "coding")[0]).toMatchObject({ row: "labs-set-coding" });
  await mount();
  const field = must(root.querySelector<HTMLInputElement>('input[aria-label="Find a switch"]'), "the field");
  act(() => { field.value = "coding"; field.dispatchEvent(new Event("input", { bubbles: true })); }); await settle();
  expect(head().textContent).toContain("0 of 12 on");
  expect(root.textContent).not.toContain("No switches match");
});

it("lists each set in one card of at most six rows, closed, in a short sentence", async () => {
  await mount();
  const card = must(root.querySelector('[data-setting="labs-sets"]'), "the card");
  // The one for a team waits until there is company.
  expect(card.querySelectorAll(".set-row")).toHaveLength(LAB_SETS.filter((x) => !x.shared).length);
  expect(LAB_SETS.length).toBeLessThanOrEqual(6);
  for (const s of LAB_SETS) {
    expect(s.gives.length, s.id).toBeLessThanOrEqual(140);
    expect(s.labs.map((id) => labById(id)?.id), s.id).toEqual([...s.labs]);
    // Nothing is turned on by default through a set, and no lab is in two of them.
    expect(s.labs.filter((id) => labById(id)?.defaultOn || LAB_SETS.some((o) => o !== s && o.labs.includes(id))), s.id).toEqual([]);
  }
});

it("says on the set itself which of its labs send words to a model or press something on a website", () => {
  for (const s of LAB_SETS) {
    const all = s.labs.map((id) => labTold(must(labById(id), id)).sentence).join(" ");
    if (/\b(your|to the) (AI )?model\b|goes to the/.test(all)) expect(s.gives, s.id).toMatch(/to your AI model/);
    if (/Mini presses the site's/.test(all)) expect(s.gives, s.id).toMatch(/Mini presses no on cookie notices for you/);
  }
});

it("finds every set by each of its names, in Settings search, the page's field and the command bar", () => {
  for (const [word, row] of Object.entries(LAB_SET_WORDS)) {
    expect(ROW_IDS.labs?.[word.toLowerCase()], word).toBe(row);
    expect(labPaletteItems(word)[0], word).toMatchObject({ data: { route: "settings/labs", row } });
  }
});
