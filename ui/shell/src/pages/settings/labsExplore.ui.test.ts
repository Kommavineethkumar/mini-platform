// @vitest-environment happy-dom
// Settings › Labs as cards (LabsExplore.tsx): the first page, an app's page, a lab's own page, and that a switch there is the list's switch.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { CANVAS_APP, FILES_APP, LABS, NOTES_APP, labById, resetLabsForTest, type LabId } from "../../state/labs";
import { LAB_ASKS } from "../../state/labAsks";
import { apps, boot } from "../../state/store";
import { must } from "../../testSupport";
import { Labs, labRowId } from "./Labs";
import { labsAt } from "./LabsExplore";
import { labApps, labKnow, labWay } from "./labFacts";
import { labPicture } from "./labScenes";
import { labGroupId, labGroups } from "./labsGroups";
import { focusSettingSoon } from "./SettingsUi";

// Decorative glyphs may otherwise fetch an app package icon from the host. The card and route stay real.
vi.mock("../common/ui", async (load) => ({ ...(await load<typeof import("../common/ui")>()), AppIcon: () => null }));

let root: HTMLElement;
let core: Record<string, unknown>;
let perApp: Record<string, Record<string, unknown>>;
const HERE = [CANVAS_APP, NOTES_APP, FILES_APP];
const initialBoot = boot.peek();
const props = { navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() };
const settle = () => act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); });
const mount = async () => { act(() => render(h(Labs, props as never), root)); await settle(); };
const names = () => [...root.querySelectorAll(".lab-open")].map((b) => b.textContent);
const press = async (el: Element | null | undefined) => { act(() => (must(el) as HTMLElement).click()); await settle(); };
const button = (words: string) => [...root.querySelectorAll("button")].find((b) => b.textContent === words);
const card = (id: LabId) => root.querySelector(`[data-lab="${id}"]`);

beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  core = {}; perApp = Object.fromEntries(HERE.map((id) => [id, {}]));
  vi.spyOn(api, "coreSettings").mockImplementation(async () => structuredClone(core));
  vi.spyOn(api, "saveCoreSettings").mockImplementation((async (patch: Record<string, unknown>) => { for (const [k, v] of Object.entries(patch)) if (v === null) delete core[k]; else core[k] = v; return core; }) as never);
  vi.spyOn(api, "settings").mockImplementation((async (id: string) => ({ ...perApp[id] })) as never);
  vi.spyOn(api, "saveSettings").mockImplementation((async (id: string, patch: Record<string, unknown>) => Object.assign(must(perApp[id]), patch)) as never);
  // The imported Home arrangement store reads core settings as soon as boot becomes ready. Keep that read on the fake too.
  localStorage.clear(); labsAt.value = {}; resetLabsForTest();
  apps.value = HERE.map((id) => ({ id, version: "1", manifest: { name: id }, enabled: true })) as never;
  boot.value = { state: "ready" } as never;
});
afterEach(() => { act(() => render(null, root)); root.remove(); boot.value = initialBoot; vi.restoreAllMocks(); vi.clearAllMocks(); });

it("opens on a few good ones and on every app and part, with how many each has", async () => {
  await mount();
  expect(root.querySelector('[data-setting="labs-try"]')?.querySelectorAll(".lab-card")).toHaveLength(3);
  const { parts, apps: groups } = labGroups();
  expect(root.querySelectorAll(".lab-tile")).toHaveLength(parts.length + groups.length);
  const canvas = must(groups.find((g) => g.place === CANVAS_APP));
  expect(root.querySelector(`[data-group="${labGroupId(CANVAS_APP)}"]`)?.textContent).toContain(`${canvas.labs.length} experiments`);
});

it("has a page for an app with all of its labs, and one for a lab, and goes back the same way", async () => {
  await mount();
  await press(root.querySelector(`[data-group="${labGroupId(CANVAS_APP)}"]`));
  const canvas = must(labGroups().apps.find((g) => g.place === CANVAS_APP));
  expect(names().sort()).toEqual(canvas.labs.map((l) => l.name).sort());
  const lab = must(canvas.labs[2]);
  await press(card(lab.id)?.querySelector(".lab-open"));
  expect(root.querySelector(".lab-hero h2")?.textContent).toBe(lab.name);
  expect(document.activeElement?.textContent).toBe(lab.name);
  await press(button("Open Canvas"));
  expect(props.openApp).toHaveBeenCalledWith(CANVAS_APP);
  act(() => { must(document.activeElement).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  await settle();
  expect(root.querySelector(".lab-place h2")?.textContent).toBe("Canvas");
  expect(document.activeElement?.textContent).toBe(lab.name); // back on the card it was opened from
  await press(button("All experiments"));
  expect(root.querySelector(".lab-tile")).not.toBeNull();
});

it("turns a lab on from its card, says it on its page, and turns all of them off with one Undo", async () => {
  await mount();
  await press(root.querySelector(`[data-group="${labGroupId(CANVAS_APP)}"]`));
  const [a, b] = must(labGroups().apps.find((g) => g.place === CANVAS_APP)).labs.filter((l) => l.switch.kind === "app" && !l.defaultOn && !l.alsoNeeds);
  for (const l of [a, b]) await press(card(must(l).id)?.querySelector('[role="switch"]'));
  expect(card(must(a).id)?.querySelector('[role="switch"]')?.getAttribute("aria-checked")).toBe("true");
  expect(perApp[CANVAS_APP]?.[must(a).switch.key]).toBe(true);
  await press(card(must(a).id)?.querySelector(".lab-open"));
  expect(root.querySelector(`[data-setting="${labRowId(must(a).id)}"]`)?.textContent).toContain("Turned on");
  act(() => { labsAt.value = {}; });
  props.toast.mockClear();
  await press(button("Turn all off"));
  expect(perApp[CANVAS_APP]?.[must(a).switch.key]).toBe(false);
  const undo = must(props.toast.mock.calls.at(-1)?.[1]) as { label: string; run: () => void };
  expect(undo.label).toBe("Undo");
  act(() => undo.run()); await settle();
  expect(perApp[CANVAS_APP]?.[must(a).switch.key]).toBe(true);
});

it("finds by words, keeps to one app when one is picked, and says so when nothing matches", async () => {
  await mount();
  const type = async (text: string) => { const el = must(root.querySelector<HTMLInputElement>('input[aria-label="Find a switch"]')); el.value = text; act(() => { el.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
  await type("table");
  expect(root.querySelectorAll(".lab-explore section").length).toBeGreaterThan(1);
  const pick = must(root.querySelector<HTMLSelectElement>('select[aria-label="Show experiments in"]'));
  pick.value = NOTES_APP; act(() => { pick.dispatchEvent(new Event("change", { bubbles: true })); }); await settle();
  expect([...root.querySelectorAll(".lab-explore section h3")].map((x) => x.textContent)).toEqual(["Notes"]);
  await type("qqqzzz");
  expect(root.textContent).toContain("No experiments match “qqqzzz”.");
  await press(button("Show all experiments"));
  expect(root.querySelector(".lab-tile")).not.toBeNull();
});

// The ordinary pending-row helper must look past the tiles, not just receive a synthetic reveal event.
it("takes a current link to an app's Labs page rather than stopping at its tile", async () => {
  await mount();
  const id = labGroupId(NOTES_APP);
  expect(root.querySelectorAll(".lab-tile").length).toBeGreaterThan(0);
  const stop = focusSettingSoon(id, root, { every: 5 });
  try {
    await vi.waitFor(async () => {
      await settle();
      expect(root.querySelector(`[data-setting="${id}"] h2`)?.textContent).toBe("Notes");
    });
    expect(names().sort()).toEqual(must(labGroups().apps.find((g) => g.place === NOTES_APP)).labs.map((l) => l.name).sort());
    expect(api.saveSettings).not.toHaveBeenCalled();
    expect(api.saveCoreSettings).not.toHaveBeenCalled();
    expect(props.openApp).not.toHaveBeenCalled();
    await press(button("All experiments"));
    expect(root.querySelector(`[data-group="${id}"]`)).not.toBeNull();
    expect(root.querySelector(`[data-setting="${id}"]`)).toBeNull();
  } finally { stop(); }
});

it("takes a link to a lab to that lab's page and lights its switch", async () => {
  await mount();
  const id = must(labGroups().apps.find((g) => g.place === NOTES_APP)?.labs[0]).id;
  focusSettingSoon(labRowId(id), document, { every: 1 });
  await vi.waitFor(async () => { await settle(); expect(root.querySelector(`.lab-explore [data-setting="${labRowId(id)}"]`)).not.toBeNull(); });
  expect(root.querySelector(".lab-hero h2")?.textContent).toBe(labById(id)?.name);
});

// This persistence flow mounts the full Labs list twice in Happy DOM.
it("keeps the list one press away, and remembers which of the two was picked", async () => {
  await mount();
  await press(button("List"));
  expect(root.querySelector(".lab-explore")).toBeNull();
  expect(root.querySelector("details.lab-group")).not.toBeNull();
  act(() => render(null, root)); await mount();
  expect(root.querySelector("details.lab-group")).not.toBeNull();
  await press(button("Cards"));
  expect(root.querySelector(".lab-explore")).not.toBeNull();
}, 20_000);

it("knows for every lab what to draw, and for some what to say first", () => {
  for (const l of LABS) expect(labPicture(l).scene, l.id).toBeTruthy();
  expect(new Set(LABS.map((l) => labPicture(l).spot)).size).toBeGreaterThan(6);
  for (const a of LAB_ASKS) for (const id of a.labs) expect(labKnow(must(labById(id))), id).not.toHaveLength(0);
  const files = must(LABS.find((l) => l.switch.kind === "app" && l.switch.app === FILES_APP));
  expect(labApps(files)[0]?.name).toBe("Files");
  expect(labWay(files, () => true)).toMatchObject({ kind: "app", name: "Files" });
  expect(labWay(files, () => false)).toBeUndefined();
});
