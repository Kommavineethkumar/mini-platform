// @vitest-environment happy-dom
// `followCoreLab`: a window that does not follow every lab (a runtime or pop-out window) follows one core lab: read now and on
// each `settings.changed` for labs, leaving every other lab as it was; a late answer never overwrites a newer one.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../api/client";
import { eventTaps } from "./store";
import { followCoreLab, labById, labMaterials, labReceipt, labsKnown, resetLabsForTest, setLab, wireLabs } from "./labs";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, coreSettings: vi.fn(async () => ({})) } };
});

const settle = () => new Promise((r) => setTimeout(r, 0));
const changed = (keys: string[]) => { for (const tap of [...eventTaps]) tap({ type: "settings.changed", keys } as never); };
let taps: Set<unknown>;

beforeEach(() => {
  taps = new Set(eventTaps);
  resetLabsForTest();
  vi.mocked(api.coreSettings).mockReset();
});
afterEach(() => {
  for (const t of [...eventTaps]) if (!taps.has(t)) eventTaps.delete(t);
  resetLabsForTest();
});

describe("wireLabs", () => {
  it("does not undo a newer settings event when the initial read finishes late", async () => {
    let resolve!: (s: Record<string, unknown>) => void;
    vi.mocked(api.coreSettings).mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    wireLabs();
    vi.mocked(api.coreSettings).mockResolvedValueOnce({ "labs.materials": true });
    changed(["labs.materials"]);
    await settle();
    expect(labMaterials.value).toBe(true);
    resolve({ "labs.materials": false });
    await settle();
    expect(labMaterials.value).toBe(true);
  });

  it("keeps a newer local save but still initializes other switches from the pending read", async () => {
    let resolve!: (s: Record<string, unknown>) => void;
    vi.mocked(api.coreSettings).mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    wireLabs();
    const lab = labById("materials");
    if (!lab) throw new Error("missing materials lab");
    await setLab(lab, true, async () => {});
    resolve({ labs: { materials: false, receipt: true } });
    await settle();
    expect(labsKnown.value).toBe(true);
    expect(labReceipt.value).toBe(true);
    expect(labMaterials.value).toBe(true);
    vi.mocked(api.coreSettings).mockResolvedValueOnce({ "labs.materials": false });
    changed(["labs"]);
    await settle();
    expect(labMaterials.value).toBe(false);
  });
});

describe("followCoreLab", () => {
  it("reads that one lab and leaves the others as they were", async () => {
    vi.mocked(api.coreSettings).mockResolvedValue({ labs: { materials: true, receipt: false } } as never);
    labReceipt.value = true; // whatever this window had
    followCoreLab("materials");
    await settle();
    expect(labMaterials.value).toBe(true);
    expect(labReceipt.value).toBe(true);
  });

  it("reads again when the host says the labs changed, and not for other settings", async () => {
    vi.mocked(api.coreSettings).mockResolvedValue({ labs: { materials: true } } as never);
    followCoreLab("materials");
    followCoreLab("materials"); // idempotent: one listener, one read
    await settle();
    expect(api.coreSettings).toHaveBeenCalledTimes(1);
    vi.mocked(api.coreSettings).mockResolvedValue({ labs: { materials: false } } as never);
    changed(["appearance.theme"]);
    await settle();
    expect(labMaterials.value).toBe(true);
    changed(["labs.materials"]);
    await settle();
    expect(labMaterials.value).toBe(false);
    expect(api.coreSettings).toHaveBeenCalledTimes(2);
  });

  it("a late answer does not overwrite a newer one", async () => {
    let first!: (v: unknown) => void;
    vi.mocked(api.coreSettings).mockImplementationOnce(() => new Promise((r) => { first = r; }) as never);
    followCoreLab("materials");
    vi.mocked(api.coreSettings).mockResolvedValueOnce({ labs: { materials: true } } as never);
    changed(["labs"]);
    await settle();
    expect(labMaterials.value).toBe(true);
    first({ labs: { materials: false } });
    await settle();
    expect(labMaterials.value).toBe(true);
  });

  it("a failed read leaves the switch as it is", async () => {
    vi.mocked(api.coreSettings).mockRejectedValue(new Error("offline"));
    followCoreLab("materials");
    await settle();
    expect(labMaterials.value).toBe(false);
  });

  it("does nothing where every lab is already followed (the main window)", async () => {
    vi.mocked(api.coreSettings).mockResolvedValue({} as never);
    wireLabs();
    await settle();
    const calls = vi.mocked(api.coreSettings).mock.calls.length;
    followCoreLab("materials");
    await settle();
    expect(vi.mocked(api.coreSettings).mock.calls.length).toBe(calls);
  });
});
