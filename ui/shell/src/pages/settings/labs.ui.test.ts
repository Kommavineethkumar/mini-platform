// @vitest-environment happy-dom
// Settings › Labs as a page: every lab has a row, the rows read and write the right switch, and a failed save is said
// on the row while the switch stays where the host has it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Fragment, h, render } from "preact";
import { act } from "preact/test-utils";
import { api, HostError } from "../../api/client";
import { UpdateReview } from "../../frame/UpdateReview";
import { LABS, BUILDER_APP, CANVAS_APP, CREATIVE_APP, PORTAL_APP, SYSMON_APP, TERMINAL_APP, resetLabsForTest, type LabId } from "../../state/labs";
import { activeContext, apps, boot, contexts } from "../../state/store";
import { recentUpdates, refreshUpdates, startUpdate, updateOffers } from "../../state/updates";
import { Labs, labGroups, labRowId } from "./Labs";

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

const app = (id: string, enabled = true, version = "1.0.0") => ({ id, version, manifest: { name: id }, enabled }) as never;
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

beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  core = {};
  perApp = { [TERMINAL_APP]: {}, [SYSMON_APP]: {} };
  apps.value = [app(TERMINAL_APP), app(SYSMON_APP)];
  boot.value = { state: "ready" };
  props.toast.mockClear();
  vi.spyOn(api, "coreSettings").mockImplementation(async () => structuredClone(core));
  vi.spyOn(api, "saveCoreSettings").mockImplementation(async (s: Record<string, unknown>) => { Object.assign(core, s); return {} as never; });
  vi.spyOn(api, "settings").mockImplementation(async (id: string) => { if (!perApp[id]) throw new Error("no such app"); return { ...perApp[id] }; });
  vi.spyOn(api, "saveSettings").mockImplementation(async (id: string, s: Record<string, unknown>) => { Object.assign(perApp[id] ?? {}, s); return {} as never; });
});
afterEach(() => { act(() => render(null, root)); root.remove(); apps.value = []; boot.value = { state: "loading" }; resetLabsForTest(); vi.restoreAllMocks(); });

describe("Settings › Labs", () => {
  it("lists the labs that are on for everyone first, then the experiments, each lab once", async () => {
    await mount();
    const groups = [...root.querySelectorAll<HTMLElement>(".set-group")];
    expect(groups.map((g) => g.querySelector(".set-group-head .t")?.textContent)).toEqual(["Part of Mini now", "Experiments"]);
    expect(groups.map((g) => g.dataset.setting)).toEqual(["labs", "labs-experiments"]);
    const shippedGroup = must(groups[0], "the shipped labs group");
    expect(shippedGroup.querySelector(".set-group-head .s")?.textContent).toBe("These are on for everyone. You can turn any of them off.");
    const ids = (g: HTMLElement) => [...g.querySelectorAll<HTMLElement>('[data-setting^="lab-"]')].map((r) => r.dataset.setting);
    const { shipped, experiments } = labGroups();
    expect(shipped.map((l) => l.id)).toEqual(LABS.filter((l) => l.defaultOn).map((l) => l.id));
    expect(shipped.length + experiments.length).toBe(LABS.length);
    expect(ids(shippedGroup)).toEqual(shipped.map((l) => labRowId(l.id)));
    expect(ids(must(groups[1], "the experiments group"))).toEqual(experiments.map((l) => labRowId(l.id)));
    // A lab in the first group is still a switch that turns off.
    expect(toggle(must(shipped[0], "a shipped lab").id).disabled).toBe(false);
  });

  it("gives every lab a row with its name, where it lives, a named switch and its sentence one press away", async () => {
    await mount();
    expect(root.querySelectorAll('[data-setting^="lab-"]')).toHaveLength(LABS.length);
    for (const lab of LABS) {
      const r = row(lab.id);
      expect(r.querySelector(".ti")?.textContent, lab.id).toContain(lab.name);
      expect(r.querySelector(".su")?.textContent, lab.id).toContain(`Where: ${lab.where}.`);
      expect(toggle(lab.id).getAttribute("aria-label"), lab.id).toBe(lab.name);
    }
    const pond = labOf("pond");
    expect(root.textContent).not.toContain(pond.sentence);
    const about = row("pond").querySelector<HTMLButtonElement>(`[aria-label="About ${pond.name}"]`) as HTMLButtonElement;
    act(() => about.click());
    expect(about.getAttribute("aria-expanded")).toBe("true");
    expect(root.querySelector('[role="tooltip"]')?.textContent).toBe(pond.sentence);
  });

  it("shows default-on labs on and the rest off when nothing has been saved, with one read per source", async () => {
    await mount();
    for (const lab of LABS.filter((l) => l.switch.kind === "core" || perApp[l.switch.app])) {
      expect(toggle(lab.id).getAttribute("aria-checked"), lab.id).toBe(lab.defaultOn ? "true" : "false");
      expect(row(lab.id).querySelector(".su")?.textContent, lab.id).toContain(lab.defaultOn ? "On by default." : "Off.");
    }
    expect(api.settings).toHaveBeenCalledTimes(2); // once per installed app that owns a lab, not once per lab
  });

  it("says which app a lab needs, and keeps its switch off and disabled, when that app is not installed or is turned off", async () => {
    apps.value = [app(TERMINAL_APP), app(SYSMON_APP, false)];
    perApp[SYSMON_APP] = { labsPond: true };
    await mount();
    for (const [id, name] of [["policyread", "Portal"], ["pond", "System Monitor"]] as const) {
      expect(row(id).querySelector(".su")?.textContent).toContain(`Needs ${name}, which is not installed.`);
      expect(toggle(id).disabled).toBe(true);
      expect(toggle(id).getAttribute("aria-checked")).toBe("false");
    }
    expect(api.settings).not.toHaveBeenCalledWith(PORTAL_APP);
    expect(toggle("copilot").disabled).toBe(false);
  });

  it("waits for an enabled app's own saved switch before offering it", async () => {
    apps.value = [app(TERMINAL_APP), app(SYSMON_APP, false)];
    perApp[SYSMON_APP] = { labsPond: true };
    await mount();
    const paper = toggle("paper");
    paper.focus();
    let release: (v: Record<string, unknown>) => void = () => undefined;
    const held = new Promise<Record<string, unknown>>((resolve) => { release = resolve; });
    vi.mocked(api.settings).mockImplementation(async (id) => id === SYSMON_APP ? held : { ...perApp[id] });
    act(() => { apps.value = [app(TERMINAL_APP), app(SYSMON_APP)]; });
    await settle();
    expect(toggle("pond").disabled).toBe(true);
    expect(row("pond").textContent).toContain("Reading this switch");
    await press("pond");
    expect(api.saveSettings).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(paper);
    expect(paper.disabled).toBe(false);
    await act(async () => { release({ labsPond: true }); });
    await settle();
    expect(toggle("pond").disabled).toBe(false);
    expect(toggle("pond").getAttribute("aria-checked")).toBe("true");
    expect(document.activeElement).toBe(paper);
    await press("pond");
    expect(api.saveSettings).toHaveBeenCalledExactlyOnceWith(SYSMON_APP, { labsPond: false });
  });

  it("waits for a fresh app switch after an availability roundtrip during reads", async () => {
    perApp[SYSMON_APP] = { labsPond: true };
    await mount();
    const paper = toggle("paper");
    paper.focus();
    expect(toggle("pond").getAttribute("aria-checked")).toBe("true");
    let releaseCore: (v: Record<string, unknown>) => void = () => undefined;
    let releasePond: (v: Record<string, unknown>) => void = () => undefined;
    const heldCore = new Promise<Record<string, unknown>>(resolve => { releaseCore = resolve; });
    const heldPond = new Promise<Record<string, unknown>>(resolve => { releasePond = resolve; });
    vi.mocked(api.coreSettings).mockImplementation(async () => heldCore);
    vi.mocked(api.settings).mockImplementation(async id => id === SYSMON_APP ? heldPond : { ...perApp[id] });
    try {
      act(() => { apps.value = [app(TERMINAL_APP), app(SYSMON_APP, false)]; });
      await settle();
      expect(toggle("pond").disabled).toBe(true);
      expect(toggle("pond").getAttribute("aria-checked")).toBe("false");
      act(() => { apps.value = [app(TERMINAL_APP), app(SYSMON_APP)]; });
      await settle();
      expect(toggle("pond").disabled).toBe(true);
      expect(row("pond").textContent).toContain("Reading this switch");
      expect(toggle("copilot").disabled).toBe(false);
      expect(paper.disabled).toBe(false);
      expect(document.activeElement).toBe(paper);
      await act(async () => { releaseCore({}); releasePond({ labsPond: false }); });
      await settle();
      expect(toggle("pond").disabled).toBe(false);
      expect(toggle("pond").getAttribute("aria-checked")).toBe("false");
      expect(document.activeElement).toBe(paper);
      expect(api.saveSettings).not.toHaveBeenCalled();
      expect(api.saveCoreSettings).not.toHaveBeenCalled();
    } finally {
      releaseCore({}); releasePond({ labsPond: false });
      await settle();
    }
  });

  it("treats an empty app list as nothing installed once the shell has loaded it", async () => {
    apps.value = [];
    await mount();
    expect(toggle("copilot").disabled).toBe(true);
    expect(row("copilot").querySelector(".su")?.textContent).toContain("Needs Terminal, which is not installed.");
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

  it("turns a core lab on and off in core settings and says where to look", async () => {
    await mount();
    const paper = labOf("paper");
    await press("paper");
    expect(toggle("paper").getAttribute("aria-checked")).toBe("true");
    expect(row("paper").querySelector(".su")?.textContent).toContain("On.");
    expect(props.toast).toHaveBeenLastCalledWith(`${paper.name} is on. Look in ${paper.where}.`);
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

  it.each([
    ["compare", BUILDER_APP, "labsCompare"],
    ["lightup", CREATIVE_APP, "labsLightUp"],
    ["droplet", CANVAS_APP, "labsDroplet"],
    ["ports", CANVAS_APP, "labsPorts"],
    ["ideas", BUILDER_APP, "labsIdeas"],
    ["apppics", BUILDER_APP, "labsAppPictures"],
    ["tallies", CANVAS_APP, "labsTallies"],
    ["appnotes", BUILDER_APP, "labsAppNotes"],
    ["otherways", BUILDER_APP, "labsOtherWays"],
    ["gaps", CANVAS_APP, "labsGaps"],
  ] as const)("keeps the %s switch in its owning app across visits", async (id, owner, key) => {
    apps.value = [app(BUILDER_APP), app(CANVAS_APP), app(CREATIVE_APP)];
    perApp = { [BUILDER_APP]: {}, [CANVAS_APP]: {}, [CREATIVE_APP]: {} };
    await mount();
    expect(toggle(id).disabled).toBe(false);
    expect(toggle(id).getAttribute("aria-checked")).toBe("false");
    await press(id);
    expect(api.saveSettings).toHaveBeenLastCalledWith(owner, { [key]: true });
    act(() => render(null, root));
    await mount();
    expect(toggle(id).getAttribute("aria-checked")).toBe("true");
    await press(id);
    expect(api.saveSettings).toHaveBeenLastCalledWith(owner, { [key]: false });
    expect(toggle(id).getAttribute("aria-checked")).toBe("false");
    expect(api.saveSettings).toHaveBeenCalledTimes(2);
    expect(api.saveCoreSettings).not.toHaveBeenCalled();
  });

  it.each([
    { key: "labsPour", chosen: ["pour", CANVAS_APP], others: [["pourcreative", CREATIVE_APP], ["pourbuilder", BUILDER_APP]] },
    { key: "labsFanOut", chosen: ["fanoutcreative", CREATIVE_APP], others: [["fanout", BUILDER_APP]] },
    { key: "labsTrail", chosen: ["trailcanvas", CANVAS_APP], others: [["trailcreative", CREATIVE_APP], ["trailbuilder", BUILDER_APP]] },
  ] as const)("keeps the shared $key key independent for each app", async ({ key, chosen, others }) => {
    const [id, owner] = chosen;
    apps.value = [app(BUILDER_APP), app(CANVAS_APP), app(CREATIVE_APP)];
    perApp = { [BUILDER_APP]: {}, [CANVAS_APP]: {}, [CREATIVE_APP]: {} };
    await mount();
    await press(id);
    act(() => render(null, root));
    await mount();
    expect(toggle(id).getAttribute("aria-checked")).toBe("true");
    for (const [other, appId] of others) {
      expect(toggle(other).disabled).toBe(false);
      expect(toggle(other).getAttribute("aria-checked")).toBe("false");
      expect(perApp[appId]).toEqual({});
    }
    expect(api.saveSettings).toHaveBeenCalledExactlyOnceWith(owner, { [key]: true });
    expect(api.saveCoreSettings).not.toHaveBeenCalled();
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
    expect(alert.textContent).toMatch(/^Co-pilot terminal is still off\. \S/);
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
    vi.mocked(startUpdate).mockImplementationOnce(async (_id, _offer, settled) => {
      settled?.("1.1.0");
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
      expect(startUpdate).toHaveBeenCalledWith(TERMINAL_APP, updateOffers.value[TERMINAL_APP], expect.any(Function));
      expect(save).toHaveBeenLastCalledWith(TERMINAL_APP, { labsCopilot: true });
      expect(toggle("copilot").getAttribute("aria-checked")).toBe("true");
      expect(row("copilot").querySelector('[role="status"]')).toBeNull();
    } finally {
      updateOffers.value = {};
      recentUpdates.value = {};
    }
  });

  it("waits for the update version requested by this row before enabling the lab", async () => {
    const tooOld = new HostError(400, { code: "invalid_input", message: "Unknown setting labsCopilot." });
    const save = vi.spyOn(api, "saveSettings").mockRejectedValueOnce(tooOld);
    updateOffers.value = { [TERMINAL_APP]: { appId: TERMINAL_APP, name: "Terminal", from: "1.0.0", to: "1.2.0", added: [], policy: "click", locked: false } };
    let settleReview: ((version?: string) => void) | undefined;
    vi.mocked(startUpdate).mockImplementationOnce(async (_id, _offer, settled) => {
      settleReview = settled;
      return "review";
    });
    try {
      await mount();
      await press("copilot");
      const button = must(row("copilot").querySelector<HTMLButtonElement>(".lab-update button"), "the update button");
      act(() => button.click());
      await settle();
      act(() => { recentUpdates.value = { [TERMINAL_APP]: { to: "1.1.0", at: Date.now() } }; });
      await settle();
      expect(save).toHaveBeenCalledTimes(1);
      expect(toggle("copilot").getAttribute("aria-checked")).toBe("false");
      act(() => { recentUpdates.value = { [TERMINAL_APP]: { to: "1.2.0", at: Date.now() } }; });
      await settle();
      expect(save).toHaveBeenCalledTimes(1);
      act(() => must(settleReview, "the requested review")("1.2.0"));
      await settle();
      expect(save).toHaveBeenCalledTimes(2);
      expect(toggle("copilot").getAttribute("aria-checked")).toBe("true");
    } finally {
      updateOffers.value = {};
      recentUpdates.value = {};
    }
  });

  it("shows a failed in-row app update, keeps the lab off, and enables it after an explicit retry succeeds", async () => {
    const real = await vi.importActual<typeof import("../../state/updates")>("../../state/updates");
    const tooOld = new HostError(400, { code: "invalid_input", message: "Unknown setting labsCopilot." });
    const save = vi.spyOn(api, "saveSettings").mockRejectedValueOnce(tooOld);
    const offer = { appId: TERMINAL_APP, name: "Terminal", from: "1.0.0", to: "1.2.0", added: [], policy: "click" as const, locked: false };
    vi.mocked(startUpdate).mockImplementationOnce(real.startUpdate).mockImplementationOnce(real.startUpdate);
    vi.spyOn(api, "updates").mockResolvedValue({ updates: [{
      appId: offer.appId, name: offer.name, installedVersion: offer.from, version: offer.to, permissionsAdded: [],
      policy: { value: offer.policy, source: "default", locked: offer.locked },
    }] });
    const update = vi.spyOn(api, "updateApp")
      .mockRejectedValueOnce(new HostError(504, { code: "timeout", message: "Update timed out." }))
      .mockResolvedValueOnce({ status: "updated", app: { version: offer.to } as never });
    updateOffers.value = { [TERMINAL_APP]: offer };
    const attempt = async () => {
      act(() => must(row("copilot").querySelector<HTMLButtonElement>(".lab-update button"), "the update button").click());
      await settle();
    };
    try {
      await mount();
      await press("copilot");
      await attempt();
      expect(row("copilot").querySelector('[role="alert"]')?.textContent).toBe("Couldn’t update Terminal. That took too long and was stopped.");
      expect(toggle("copilot").getAttribute("aria-checked")).toBe("false");
      expect(save).toHaveBeenCalledTimes(1);
      expect(update).toHaveBeenCalledTimes(1);
      await attempt();
      expect(row("copilot").querySelector('[role="alert"]')).toBeNull();
      expect(toggle("copilot").getAttribute("aria-checked")).toBe("true");
      expect(save).toHaveBeenCalledTimes(2);
      expect(update).toHaveBeenCalledTimes(2);
    } finally {
      real.updateFailures.value = {};
      updateOffers.value = {};
      recentUpdates.value = {};
    }
  });

  it.each(["keep", "accept", "leave"])("only a review accepted while in Labs turns on its switch (action: %s)", async (action) => {
    const real = await vi.importActual<typeof import("../../state/updates")>("../../state/updates");
    const accept = action !== "keep";
    const enableSwitch = action === "accept";
    const tooOld = new HostError(400, { code: "invalid_input", message: "Unknown setting labsCopilot." });
    const save = vi.spyOn(api, "saveSettings").mockRejectedValueOnce(tooOld);
    const added = [{ id: "vault", change: "new" as const }];
    const offer = { appId: TERMINAL_APP, name: "Terminal", from: "1.0.0", to: "1.2.0", added, policy: "click" as const, locked: false };
    const review = { reviewId: "lab-review", app: { id: TERMINAL_APP, name: "Terminal", version: offer.to, publisher: "Example" },
      scope: { kind: "user" }, capabilities: [{ id: "vault", autoGranted: false }], update: { from: offer.from, added } };
    vi.mocked(startUpdate).mockImplementationOnce(real.startUpdate);
    vi.spyOn(api, "updates").mockResolvedValue({ updates: [{
      appId: offer.appId, name: offer.name, installedVersion: offer.from, version: offer.to, permissionsAdded: added,
      policy: { value: offer.policy, source: "default", locked: offer.locked },
    }] });
    vi.spyOn(api, "updateApp").mockResolvedValueOnce({ status: "review", review })
      .mockResolvedValueOnce({ status: "updated", app: { version: offer.to } as never });
    const confirm = vi.spyOn(api, "confirmInstall").mockResolvedValue({ status: "installed", app: { version: offer.to } as never });
    updateOffers.value = { [TERMINAL_APP]: offer };
    const frame = (showLabs: boolean) => h(Fragment, null, showLabs ? h(Labs, props) : null, h(UpdateReview, { key: "frame-update-review" }));
    try {
      act(() => render(frame(true), root));
      await settle();
      await press("copilot");
      const update = must(row("copilot").querySelector<HTMLButtonElement>(".lab-update button"), "the update button");
      act(() => update.click());
      await settle();
      if (action === "leave") {
        act(() => render(frame(false), root));
        await settle();
        expect(root.querySelector(`[data-setting="${labRowId("copilot")}"]`)).toBeNull();
      }
      const label = accept ? "Accept and update" : "Keep current";
      act(() => must([...document.querySelectorAll("button")].find((b) => b.textContent === label), label).click());
      await settle();
      expect(confirm).toHaveBeenCalledTimes(accept ? 1 : 0);
      if (accept) expect(confirm).toHaveBeenCalledWith(review.reviewId, ["vault"]);
      if (action === "leave") {
        expect(real.recentUpdates.value[TERMINAL_APP]?.to).toBe(offer.to);
        act(() => render(frame(true), root));
        await settle();
      }
      expect(toggle("copilot").getAttribute("aria-checked")).toBe(String(enableSwitch));

      await act(async () => { await real.startUpdate(TERMINAL_APP, offer); });
      await settle();
      expect(real.recentUpdates.value[TERMINAL_APP]?.to).toBe(offer.to);
      expect(save).toHaveBeenCalledTimes(enableSwitch ? 2 : 1);
      expect(toggle("copilot").getAttribute("aria-checked")).toBe(String(enableSwitch));
    } finally {
      real.updateReview.value = null;
      updateOffers.value = {};
      recentUpdates.value = {};
    }
  });

  it.each(["stay", "switch", "round trip"])("only enables an approved, queued Lab in the original visit (%s)", async (path) => {
    const real = await vi.importActual<typeof import("../../state/updates")>("../../state/updates");
    const tooOld = new HostError(400, { code: "invalid_input", message: "Unknown setting labsCopilot." });
    const save = vi.spyOn(api, "saveSettings").mockRejectedValueOnce(tooOld);
    const before = contexts.peek();
    const enter = (workspace: string) => act(() => { contexts.value = { local: [], accounts: [], active: { workspace } }; });
    const added = [{ id: "vault", change: "new" as const }];
    const offer = { appId: TERMINAL_APP, name: "Terminal", from: "1.0.0", to: "1.2.0", added, policy: "click" as const, locked: false };
    const review = { reviewId: "queued-lab-review", app: { id: TERMINAL_APP, name: "Terminal", version: offer.to, publisher: "Example" },
      scope: { kind: "user" }, capabilities: [{ id: "vault", autoGranted: false }], update: { from: offer.from, added } };
    vi.mocked(startUpdate).mockImplementationOnce(real.startUpdate);
    vi.spyOn(api, "updates").mockResolvedValue({ updates: [] });
    vi.spyOn(api, "updateApp").mockResolvedValueOnce({ status: "review", review });
    const confirm = vi.spyOn(api, "confirmInstall").mockResolvedValue({ status: "installed", app: { version: offer.to } as never });
    let release = () => {};
    vi.mocked(api.saveCoreSettings).mockImplementationOnce((patch) => new Promise((resolve) => {
      release = () => { Object.assign(core, patch); resolve({}); };
    }));
    updateOffers.value = { [TERMINAL_APP]: offer };
    try {
      enter("ws-a");
      expect(activeContext.peek()?.workspace).toBe("ws-a");
      act(() => render(h(Fragment, null, h(Labs, props), h(UpdateReview, {})), root));
      await settle();
      await press("copilot");
      await press("paper"); // Holds the write queue before the review settles.
      expect(api.saveCoreSettings).toHaveBeenCalledOnce();
      const update = must(row("copilot").querySelector<HTMLButtonElement>(".lab-update button"), "update button");
      act(() => update.click());
      await settle();
      act(() => must([...document.querySelectorAll("button")].find((b) => b.textContent === "Accept and update"), "accept button").click());
      await settle();
      expect(confirm).toHaveBeenCalledExactlyOnceWith(review.reviewId, ["vault"]);
      expect(save).toHaveBeenCalledTimes(1);
      expect(toggle("copilot").getAttribute("aria-checked")).toBe("false");

      if (path !== "stay") enter("ws-b");
      if (path === "round trip") enter("ws-a");
      release();
      await settle();
      expect(save).toHaveBeenCalledTimes(path === "stay" ? 2 : 1);
      expect(toggle("copilot").getAttribute("aria-checked")).toBe(String(path === "stay"));
      if (path !== "stay") {
        await press("copilot");
        expect(save).toHaveBeenLastCalledWith(TERMINAL_APP, { labsCopilot: true });
        expect(toggle("copilot").getAttribute("aria-checked")).toBe("true");
      }
    } finally {
      contexts.value = before;
      real.updateReview.value = null;
      updateOffers.value = {};
      recentUpdates.value = {};
    }
  });

  it("retires the old-version update prompt when the app updates elsewhere, without turning the lab on", async () => {
    const tooOld = new HostError(400, { code: "invalid_input", message: "Unknown setting labsCopilot." });
    const save = vi.spyOn(api, "saveSettings").mockRejectedValueOnce(tooOld);
    const offer = { appId: TERMINAL_APP, name: "Terminal", from: "1.0.0", to: "1.2.0", added: [], policy: "click" as const, locked: false };
    apps.value = [app(TERMINAL_APP, true, offer.from), app(SYSMON_APP)];
    updateOffers.value = { [TERMINAL_APP]: offer };
    try {
      await mount();
      await press("copilot");
      expect(row("copilot").querySelector(".lab-update")?.textContent).toContain("You have 1.0.0.");
      // The host's installed-app refresh can finish before its update-offer refresh.
      act(() => { apps.value = [app(TERMINAL_APP, true, offer.to), app(SYSMON_APP)]; });
      await settle();
      expect(row("copilot").querySelector(".lab-update")).toBeNull();
      expect(toggle("copilot").getAttribute("aria-checked")).toBe("false");
      expect(save).toHaveBeenCalledTimes(1);
      await press("copilot");
      expect(toggle("copilot").getAttribute("aria-checked")).toBe("true");
      expect(save).toHaveBeenCalledTimes(2);
    } finally {
      updateOffers.value = {};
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

  it.each(["stay", "leave"] as const)("only saves a queued switch and reports its receipt in the original Labs visit (%s)", async (path) => {
    let release: () => void = () => {};
    vi.mocked(api.saveSettings).mockImplementationOnce((id, patch) => new Promise((resolve) => {
      release = () => { Object.assign(perApp[id] ?? {}, patch); resolve({} as never); };
    }));
    try {
      await mount();
      await press("copilot");
      await press("pond");
      expect(api.saveSettings).toHaveBeenCalledOnce();
      if (path === "leave") {
        act(() => render(null, root));
        await mount();
      }
      release();
      await settle();
      expect(perApp[TERMINAL_APP]).toEqual({ labsCopilot: true }); // The original dispatched fake save may finish.
      expect(api.saveSettings).toHaveBeenCalledTimes(path === "stay" ? 2 : 1);
      expect(perApp[SYSMON_APP]).toEqual(path === "stay" ? { labsPond: true } : {});
      expect(props.toast).toHaveBeenCalledTimes(path === "stay" ? 2 : 0);
      if (path === "leave") {
        expect(toggle("pond").getAttribute("aria-checked")).toBe("false");
        await press("pond"); // a new deliberate press in the current visit
        expect(api.saveSettings).toHaveBeenLastCalledWith(SYSMON_APP, { labsPond: true });
        expect(props.toast).toHaveBeenCalledTimes(1);
      }
      expect(toggle("pond").getAttribute("aria-checked")).toBe("true");
    } finally { release(); await settle(); }
  });

  it.each([false, true])("serializes admitted writes across a retired Labs visit and refreshes the current page (new write: %s)", async (fresh) => {
    core = { labs: { kin: false } };
    let release = () => {};
    vi.mocked(api.saveCoreSettings).mockImplementationOnce((patch) => new Promise((done) => {
      release = () => { Object.assign(core, patch); done({}); };
    }));
    try {
      await mount();
      await press("paper");
      await press("pointlive"); // not yet admitted, and the original visit is about to retire
      expect(api.saveCoreSettings).toHaveBeenCalledTimes(1);
      act(() => render(null, root));
      await mount();
      expect(toggle("paper").getAttribute("aria-checked")).toBe("false");
      if (fresh) await press("tape");
      expect(api.saveCoreSettings).toHaveBeenCalledTimes(1);
      release();
      // Wait for both the confirmed write and its page reload, not just a fixed number of microtasks.
      await vi.waitFor(async () => {
        await settle();
        expect(api.saveCoreSettings).toHaveBeenCalledTimes(fresh ? 2 : 1);
        expect(core).toEqual({ labs: { kin: false, paper: true, ...(fresh ? { tape: true } : {}) } });
        expect(toggle("paper").getAttribute("aria-checked")).toBe("true");
        expect(toggle("pointlive").getAttribute("aria-checked")).toBe("false");
        expect(toggle("tape").getAttribute("aria-checked")).toBe(fresh ? "true" : "false");
        expect(props.toast).toHaveBeenCalledTimes(fresh ? 1 : 0);
      });
    } finally {
      release();
      await settle();
    }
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
