import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./mini", () => ({ mini: { intents: { send: vi.fn() }, ui: { toastError: vi.fn() }, kv: { get: vi.fn(), set: vi.fn() } }, standalone: false, viewInstance: () => "v1", viewParams: () => ({}), ready: async () => ({}) }));
vi.mock("./pages", () => ({ capturePageRect: vi.fn(), pageContainerRect: vi.fn() }));
vi.mock("./live", () => ({ quietToast: vi.fn() }));

const S = await import("./state");
const R = await import("./regionLasso");

const bounds = { x: 0, y: 80, w: 1000, h: 600 };
const page = { mediaType: "image/png" as const, data: "UEFHRQ==" };
const cut = { mediaType: "image/png" as const, data: "Q1VU" };

describe("lasso a region, live (BRW-22)", () => {
  const deps = {
    bounds: vi.fn(() => bounds),
    capture: vi.fn(async () => page as typeof page | null),
    crop: vi.fn(async () => cut as typeof cut | null),
    ask: vi.fn(async () => ({ ok: true })),
    copyImage: vi.fn(async () => true),
    readText: vi.fn(async (): Promise<unknown> => "Ferry times\nDeparts 09:40"),
    saveToNotes: vi.fn(),
    note: vi.fn(), fail: vi.fn(),
  };
  const setTab = (extra: Record<string, unknown> = {}) => { S.tabs.value = { tabs: [{ id: "t1", url: "https://harbourline.example/ferry", title: "Ferry", private: false, lastActive: 1, ...extra } as never], groups: [], activeId: "t1", rev: 0 }; };
  beforeEach(() => { for (const f of Object.values(deps)) f.mockClear(); deps.capture.mockImplementation(async () => page); deps.crop.mockImplementation(async () => cut); deps.readText.mockImplementation(async () => "Ferry times\nDeparts 09:40"); R.cancelRegionLasso(); setTab(); });

  it("pictures the page first, then cuts out the dragged part and offers it", async () => {
    expect(await R.startRegionLasso("t1", deps)).toBe(true);
    expect(deps.capture).toHaveBeenCalledWith("t1", bounds);
    expect(R.regionLasso.value?.phase).toBe("picking");
    await R.finishRegion({ x: 120, y: 308, w: 620, h: 204 }, deps);
    expect(deps.crop).toHaveBeenCalledWith(page, bounds, { x: 120, y: 308, w: 620, h: 204 }, 1600);
    expect(R.regionLasso.value).toMatchObject({ phase: "picked", share: "62×34%", picture: cut });
  });

  it.each([page, null])("ignores an earlier capture after Lasso restarts in the same tab (%j)", async (oldPicture) => {
    let oldReply!: (value: typeof page | null) => void;
    let newReply!: (value: typeof page | null) => void;
    deps.capture.mockImplementationOnce(() => new Promise(resolve => { oldReply = resolve; }));
    deps.capture.mockImplementationOnce(() => new Promise(resolve => { newReply = resolve; }));
    const old = R.startRegionLasso("t1", deps);
    R.cancelRegionLasso();
    const next = R.startRegionLasso("t1", deps);
    oldReply(oldPicture);
    const oldResult = await old;
    const stillStarting = R.regionLasso.value?.phase;
    newReply(cut);
    expect(await next).toBe(true);
    expect(oldResult).toBe(false);
    expect(stillStarting).toBe("starting");
    expect(R.regionLasso.value).toMatchObject({ phase: "picking", page: cut });
    expect(deps.fail).not.toHaveBeenCalled();
  });

  it("Ask hands the Agent the picture as a draft and closes", async () => {
    await R.startRegionLasso("t1", deps);
    await R.finishRegion({ x: 120, y: 308, w: 620, h: 204 }, deps);
    await R.askAboutRegion(deps);
    expect(R.regionLasso.value).toBeNull();
    const data = (deps.ask.mock.calls[0] as unknown as [{ prompt: string; attachments: { kind: string; data?: string }[] }])[0];
    expect(data.prompt).toBe("");
    expect(data.attachments[0]).toMatchObject({ kind: "image", data: "Q1VU" });
  });

  it("keeps the exact cut for an explicit retry when the clipboard refuses", async () => {
    await R.startRegionLasso("t1", deps);
    await R.finishRegion({ x: 120, y: 308, w: 620, h: 204 }, deps);
    await R.copyRegion(deps);
    expect(deps.copyImage).toHaveBeenCalledWith(cut);
    expect(deps.note).toHaveBeenCalledWith("Image copied");
    expect(R.regionLasso.value).toBeNull();
    deps.copyImage.mockResolvedValueOnce(false);
    await R.startRegionLasso("t1", deps);
    await R.finishRegion({ x: 120, y: 308, w: 620, h: 204 }, deps);
    const picked = R.regionLasso.value;
    await R.copyRegion(deps);
    expect(deps.fail).toHaveBeenCalledWith(expect.stringContaining("Couldn't copy the image"));
    expect(R.regionLasso.value).toBe(picked);
    await R.copyRegion(deps);
    expect(deps.copyImage).toHaveBeenLastCalledWith(cut);
    expect(deps.capture).toHaveBeenCalledTimes(2);
    expect(R.regionLasso.value).toBeNull();
  });

  it("does not queue two copies or let a late clipboard reply dismiss a newer selection", async () => {
    await R.startRegionLasso("t1", deps);
    await R.finishRegion({ x: 120, y: 308, w: 620, h: 204 }, deps);
    let confirm = (_copied: boolean) => {};
    deps.copyImage.mockImplementationOnce(() => new Promise<boolean>((resolve) => { confirm = resolve; }));
    const inFlight = R.copyRegion(deps);
    try {
      await R.copyRegion(deps);
      expect(deps.copyImage).toHaveBeenCalledTimes(1);
      await R.startRegionLasso("t1", deps);
      await R.finishRegion({ x: 120, y: 308, w: 620, h: 204 }, deps);
      const replacement = R.regionLasso.value;
      confirm(true);
      await inFlight;
      expect(R.regionLasso.value).toBe(replacement);
      expect(deps.note).not.toHaveBeenCalled();
    } finally { confirm(false); await inFlight; }
  });

  it("refuses private and agent tabs before anything is pictured", async () => {
    setTab({ private: true });
    expect(await R.startRegionLasso("t1", deps)).toBe(false);
    setTab({ agent: true });
    expect(await R.startRegionLasso("t1", deps)).toBe(false);
    expect(deps.capture).not.toHaveBeenCalled();
    expect(R.regionLasso.value).toBeNull();
  });

  it("a click is not a region, and a page that could not be pictured says so", async () => {
    await R.startRegionLasso("t1", deps);
    await R.finishRegion({ x: 10, y: 90, w: 4, h: 4 }, deps);
    expect(R.regionLasso.value).toBeNull();
    expect(deps.crop).not.toHaveBeenCalled();
    deps.capture.mockResolvedValueOnce(null);
    expect(await R.startRegionLasso("t1", deps)).toBe(false);
    expect(deps.fail).toHaveBeenCalledWith(expect.stringContaining("Couldn't take a picture"));
  });

  it("drops the pictures when the tab moves to another page", async () => {
    await R.startRegionLasso("t1", deps);
    await R.finishRegion({ x: 120, y: 308, w: 620, h: 204 }, deps);
    setTab({ url: "https://harbourline.example/other" });
    R.dropStaleRegion();
    expect(R.regionLasso.value).toBeNull();
  });

  const picked = async () => { await R.startRegionLasso("t1", deps); await R.finishRegion({ x: 120, y: 308, w: 620, h: 204 }, deps); };

  it("Save text to Notes reads the text inside the region and opens Notes' sheet with it, citing the page and the tab", async () => {
    await picked();
    await R.saveRegionText(deps);
    expect(deps.readText).toHaveBeenCalledWith("t1", { x: 0.12, y: 0.38, w: 0.62, h: 0.34 });
    expect(R.regionLasso.value).toBeNull();
    expect(deps.saveToNotes).toHaveBeenCalledWith({
      capture: { url: "https://harbourline.example/ferry", title: "Ferry", selection: "Ferry times\nDeparts 09:40", app: "Browser", prefer: "clip" },
      kinFrom: "t1", kinPage: "https://harbourline.example/ferry",
    });
  });

  it("a region with no text keeps the card and says Notes keeps text; nothing is saved", async () => {
    await picked();
    deps.readText.mockResolvedValueOnce("  \n ");
    await R.saveRegionText(deps);
    expect(deps.saveToNotes).not.toHaveBeenCalled();
    expect(R.regionLasso.value).toMatchObject({ phase: "picked", notice: "This area has no text to keep. Notes keeps text." });
    // The page could not be read (a preview of another site): said as such, still nothing saved.
    deps.readText.mockRejectedValueOnce(new Error("cross-origin"));
    await R.saveRegionText(deps);
    expect(R.regionLasso.value).toMatchObject({ phase: "picked", notice: "Couldn't read the text in that part of the page." });
    expect(deps.saveToNotes).not.toHaveBeenCalled();
  });

  it("never reads or hands over a page that became private or the agent's, or moved on, while reading", async () => {
    await picked();
    setTab({ private: true });
    await R.saveRegionText(deps);
    expect(deps.readText).not.toHaveBeenCalled();
    expect(R.regionLasso.value).toBeNull();
    setTab();
    await picked();
    deps.readText.mockImplementationOnce(async () => { setTab({ agent: true }); return "secret"; });
    await R.saveRegionText(deps);
    expect(deps.saveToNotes).not.toHaveBeenCalled();
    expect(R.regionLasso.value).toBeNull();
  });
});
