// @vitest-environment happy-dom
// Settings › Labs, the one switch for everything: what one press turns on and what it leaves for the person, that turning it off puts
// their own choices back, and how it reads when only some are on, a new lab came, or an app is too old.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api, HostError } from "../../api/client";
import { LAB_ASKS, labAsks } from "../../state/labAsks";
import { LABS, NOTES_APP, BUILDER_APP, BROWSER_APP, labById, labCameOn, type LabId } from "../../state/labs";
import { labTold } from "../../state/labsTold";
import { apps, boot } from "../../state/store";
import { Labs, openLabGroups } from "./Labs";
import { searchSettings } from "./search";

vi.mock("../../state/updates", async (real) => ({ ...(await real<typeof import("../../state/updates")>()), refreshUpdates: vi.fn(async () => {}) }));

// Every press here draws the page with hundreds of switches again.
vi.setConfig({ testTimeout: 30_000 });

let root: HTMLElement, core: Record<string, unknown>, perApp: Record<string, Record<string, unknown>>;
let unknown: ReadonlySet<string>;
const props = { navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() };
const settle = async () => { for (let i = 0; i < 60; i++) await act(async () => { await Promise.resolve(); }); };
const mount = async () => { act(() => render(h(Labs, props), root)); await settle(); };
function must<T>(found: T | null | undefined, what: string): T { if (found == null) throw new Error(`missing: ${what}`); return found; }
const card = () => must(root.querySelector<HTMLElement>('[data-setting="labs-everything"]'), "the card");
const all = () => must(card().querySelector<HTMLButtonElement>('[role="switch"][aria-label="All Labs features"]'), "the switch");
const checked = () => all().getAttribute("aria-checked") === "true";
const press = async (el: HTMLElement) => { act(() => el.click()); await settle(); };
const button = (words: RegExp) => [...card().querySelectorAll("button")].find((b) => words.test(b.textContent ?? ""));
const lab = (id: LabId) => must(labById(id), id);
const valueOfLab = (id: LabId) => { const s = lab(id).switch; return s.kind === "core" ? core[s.key] : perApp[s.app]?.[s.key]; };
const HERE = [NOTES_APP, BUILDER_APP, BROWSER_APP];
const here = LABS.filter((l) => l.switch.kind === "core" || HERE.includes(l.switch.app));
const mine = here.filter((l) => !labAsks(l.id));
const lastToast = () => must(props.toast.mock.lastCall, "a notice") as [string, { label: string; run: () => void }];

beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  core = {}; perApp = Object.fromEntries(HERE.map((id) => [id, {}])); unknown = new Set();
  apps.value = HERE.map((id) => ({ id, version: "1", manifest: { name: id }, enabled: true })) as never;
  boot.value = { state: "ready" } as never;
  props.toast.mockClear(); localStorage.clear(); localStorage.setItem("mini.labs.view", "list"); openLabGroups.value = new Set();
  vi.spyOn(api, "coreSettings").mockImplementation(async () => structuredClone(core));
  vi.spyOn(api, "saveCoreSettings").mockImplementation((async (patch: Record<string, unknown>) => {
    for (const [k, v] of Object.entries(patch)) if (v === null) delete core[k]; else core[k] = v;
  }) as never);
  vi.spyOn(api, "settings").mockImplementation(async (id) => structuredClone(must(perApp[id], id)));
  vi.spyOn(api, "saveSettings").mockImplementation(async (id, patch) => {
    const no = Object.keys(patch).find((k) => unknown.has(k));
    if (no) throw new HostError(400, { code: "invalid_input", message: `Unknown setting ${no}.` } as never);
    Object.assign(must(perApp[id], id), patch); return {} as never;
  });
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });

describe("turning everything on", () => {
  it("turns on every lab here but the ones that need their own yes, in one save for Mini and one for each app", async () => {
    await mount();
    expect(checked()).toBe(false);
    await press(all());
    for (const l of here) expect([l.id, valueOfLab(l.id) === true || l.defaultOn === true || l.comesWith === "nocode"]).toEqual([l.id, !labAsks(l.id)]);
    expect(checked()).toBe(true);
    expect(card().textContent).toContain(`${mine.length} of ${mine.length} on.`);
    expect(api.saveSettings).toHaveBeenCalledTimes(HERE.length);
    expect(api.saveCoreSettings).toHaveBeenCalledTimes(1);
    expect(lastToast()[0]).toMatch(/^\d+ features turned on\.$/);
  });

  it("lists what it left, each with its own switch, by what turning it on starts", async () => {
    await mount();
    await press(all());
    const list = must(card().querySelector<HTMLDetailsElement>('details[data-more="labs-asks"]'), "the list");
    expect(list.open).toBe(false);
    for (const a of LAB_ASKS) expect(list.textContent).toContain(a.name);
    const tape = must(list.querySelector<HTMLButtonElement>(`[role="switch"][aria-label="${lab("tape").name}"]`), "its own switch");
    expect(tape.getAttribute("aria-checked")).toBe("false");
    await press(tape);
    expect(core["labs.tape"]).toBe(true);
    // The person turned that one on, so the big switch does not take it away.
    await press(all());
    expect(core["labs.tape"]).toBe(true);
  });

  it("leaves apps that are not installed alone", async () => {
    await mount();
    await press(all());
    expect(vi.mocked(api.saveSettings).mock.calls.map(([id]) => id).sort()).toEqual([...HERE].sort());
  });
});

describe("turning it off again", () => {
  it("puts back what the person had: on stays on, off goes off, also one Mini comes with that they had turned off", async () => {
    core = { "labs.pair": true, "labs.kin": false };
    perApp[NOTES_APP] = { labsTodos: true };
    await mount();
    await press(all());
    expect(core["labs.kin"]).toBe(true);
    await press(all());
    expect(checked()).toBe(false);
    for (const l of mine) {
      const want = l.id === "pair" || l.id === "todos" ? true : l.id === "kin" ? false : labCameOn(l);
      expect([l.id, valueOfLab(l.id) ?? labCameOn(l)]).toEqual([l.id, want]);
    }
    expect(core["labs.all"]).toBeUndefined();
    expect(lastToast()[0]).toBe("Your switches are back as they were.");
    expect(root.querySelectorAll('[data-setting="labs-on"] [role="switch"][aria-checked="false"]')).toHaveLength(0);
  });

  it("remembers after the page was closed, and one turned off by hand in between stays off", async () => {
    core = { "labs.pair": true };
    await mount();
    await press(all());
    act(() => render(null, root));
    core["labs.pair"] = false;
    await mount();
    expect(checked()).toBe(true);
    await press(all());
    expect(core["labs.pair"]).toBe(false);
    expect(core["labs.glide"]).toBe(false);
  });

  it("Undo takes back the press either way", async () => {
    core = { "labs.pair": true };
    await mount();
    await press(all());
    act(() => lastToast()[1].run()); await settle();
    expect(checked()).toBe(false);
    expect([core["labs.pair"], core["labs.glide"]]).toEqual([true, false]);
    await press(all()); await press(all());
    act(() => lastToast()[1].run()); await settle();
    expect(checked()).toBe(true);
    expect(core["labs.glide"]).toBe(true);
    await press(all());
    expect([core["labs.pair"], core["labs.glide"]]).toEqual([true, false]);
  });

  it("with everything turned on by hand it is on, and turning it off leaves what Mini came with", async () => {
    for (const l of mine) if (l.switch.kind === "core") core[l.switch.key] = true; else must(perApp[l.switch.app], "app")[l.switch.key] = true;
    await mount();
    expect(checked()).toBe(true);
    expect(card().textContent).toContain("leaves only what Mini came with");
    await press(all());
    for (const l of mine) expect([l.id, valueOfLab(l.id)]).toEqual([l.id, labCameOn(l)]);
  });
});

describe("how it reads in between", () => {
  it("only some on: off, with the count", async () => {
    core = { "labs.pair": true };
    await mount();
    expect(checked()).toBe(false);
    expect(card().textContent).toContain(`${mine.filter(labCameOn).length + 1} of ${mine.length} on.`);
  });

  it("a lab that came later stays off while it is on, and one press adds it", async () => {
    await mount();
    await press(all());
    act(() => render(null, root));
    delete core["labs.glide"]; delete core["labs.tilt"];
    core["labs.all"] = { turned: (core["labs.all"] as { turned: string[] }).turned.filter((id) => id !== "glide" && id !== "tilt") };
    await mount();
    expect(checked()).toBe(true);
    await press(must(button(/^Turn on the other 2$/), "the button for the rest"));
    expect([core["labs.glide"], core["labs.tilt"]]).toEqual([true, true]);
    await press(all());
    expect([core["labs.glide"], core["labs.tilt"]]).toEqual([false, false]);
  });

  it("an app older than one of its labs: the others come on, and that one is listed as needing the update", async () => {
    unknown = new Set(["labsTodos"]);
    await mount();
    await press(all());
    for (let i = 0; i < 6; i++) await settle(); // Notes is saved one lab at a time
    expect(valueOfLab("todaynote")).toBe(true);
    expect(valueOfLab("todos")).toBeUndefined();
    expect((core["labs.all"] as { turned: string[] }).turned).not.toContain("todos");
    const list = must(card().querySelector<HTMLDetailsElement>('details[data-more="labs-asks"]'), "the list");
    expect(list.open).toBe(true);
    expect(list.textContent).toContain("Need a newer app first");
    expect(list.querySelector(`[role="switch"][aria-label="${lab("todos").name}"]`)).not.toBeNull();
    expect(lastToast()[0]).toContain("1 feature could not be turned on");
  });

  it("a setting the host refuses says why on its row and nothing claims it is on", async () => {
    vi.mocked(api.saveCoreSettings).mockRejectedValue(new HostError(500, { code: "internal", message: "The disk is full." } as never));
    await mount();
    await press(all());
    expect(checked()).toBe(false);
    expect(props.toast.mock.lastCall?.[0]).toContain("Nothing was changed.");
    expect(api.saveSettings).not.toHaveBeenCalled();
  });

  it("Put them back turns it off too", async () => {
    await mount();
    await press(all());
    await press(must([...root.querySelectorAll<HTMLButtonElement>("button[aria-pressed]")].find((b) => b.textContent?.startsWith("Turned on")), "the chip"));
    await press(must([...root.querySelectorAll("button")].find((b) => b.textContent === "Put them back"), "Put them back"));
    expect(core["labs.all"]).toBeUndefined();
    expect([core["labs.glide"], core["labs.kin"], perApp[NOTES_APP]?.labsTodos]).toEqual([false, undefined, false]);
    expect(lastToast()[0]).toBe("Your switches are back to how Mini came.");
  });
});

it("Settings search finds it", () => {
  for (const q of ["all labs", "enable all labs", "turn on all labs features"]) expect(searchSettings([{ value: "labs", label: "Labs", icon: "zap" }], q)[0]).toMatchObject({ value: "labs", row: "labs-all" });
});

// A lab that starts something on its own must not come on with one press for everything. The words below are the ones that give such a
// lab away; the ones in FREE say them about something the person presses for.
it("a lab whose words say that it keeps, sends or allows something by itself is in labAsks.ts", () => {
  const FREE: readonly LabId[] = ["phonepresent", "decide", "filetree", "filldetails"];
  const tells = /for \d+ days|keeps a (dated )?(record|film|diary)|remembers (which|where|what)|what Mini notes|then on Mini notes|on this device, sealed|paired phone|your computer (sends|shares)|device you connected|everyone (in the session )?sees (when|where|who)|sees only names|its own next run|what you use is counted|presses .* for you|goes to the voice|agents? you connected|notices the actions|looks at the apps/i;
  expect(LABS.filter((l) => tells.test(labTold(l).sentence) && !labAsks(l.id) && !FREE.includes(l.id)).map((l) => l.id)).toEqual([]);
  const ids = LAB_ASKS.flatMap((a) => a.labs);
  expect(new Set(ids).size).toBe(ids.length);
  expect(ids.filter((id) => !labById(id) || labCameOn(lab(id)))).toEqual([]);
});
