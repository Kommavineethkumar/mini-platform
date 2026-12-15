import { beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

vi.mock("./mini", () => ({ mini: { intents: { send: vi.fn() }, ui: { toastError: vi.fn() }, kv: { get: vi.fn(), set: vi.fn() } }, standalone: false, viewInstance: () => "v1", viewParams: () => ({}), ready: async () => ({}) }));
vi.mock("./pages", async () => {
  const { signal } = await import("@preact/signals");
  return { capturePageRect: vi.fn(), pageContainerRect: vi.fn(), pages: signal({}) };
});
vi.mock("./live", () => ({ quietToast: vi.fn() }));
vi.mock("./shell", () => ({ occlude: () => () => {} }));

const S = await import("./state");
const { pages } = await import("./pages");
const R = await import("./regionLasso");
const { mini } = await import("./mini");
const { RegionLasso } = await import("./ui/RegionLasso");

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
  beforeEach(() => { for (const f of Object.values(deps)) f.mockClear(); deps.capture.mockImplementation(async () => page); deps.crop.mockImplementation(async () => cut); deps.readText.mockImplementation(async () => "Ferry times\nDeparts 09:40"); R.cancelRegionLasso(); setTab(); pages.value = { t1: { wvId: "page-t1", loading: false, loadCompletion: 1 } }; });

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

  it.each(["none", "denied"] as const)("keeps the selected region through the Agent’s %s reply", async (status) => {
    type Reply = Awaited<ReturnType<typeof mini.intents.send>>;
    let reply!: (value: Reply) => void;
    const pending = new Promise<Reply>(resolve => { reply = resolve; });
    const send = vi.mocked(mini.intents.send);
    send.mockReset();
    send.mockReturnValueOnce(pending).mockResolvedValueOnce({ ok: true, status: "opened", handler: "dev.mini.agent" });
    const toast = vi.mocked(mini.ui.toastError);
    toast.mockClear();
    await R.startRegionLasso("t1", deps);
    await R.finishRegion({ x: 120, y: 308, w: 620, h: 204 }, deps);
    const original = R.regionLasso.value;
    const root = document.createElement("div");
    document.body.append(root);
    const ask = () => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Ask about it");
    try {
      await act(() => render(h(RegionLasso, {}), root));
      const first = ask();
      expect(first).toBeDefined();
      await act(() => { first?.click(); first?.click(); });
      expect(send).toHaveBeenCalledTimes(1);
      expect(root.querySelector('[aria-label="Region selected"]')).not.toBeNull();
      await act(async () => { reply({ ok: false, status, handler: null }); await pending; });
      expect(R.regionLasso.value).toBe(original);
      expect(ask()?.disabled).toBe(false);
      expect(toast).toHaveBeenCalledWith(expect.stringContaining("Your selection was kept"));
      const exact = send.mock.calls[0]?.[0];
      expect(exact).toMatchObject({ intent: "ask.agent", data: { prompt: "", attachments: [expect.objectContaining({ data: cut.data }), expect.anything()] } });
      await act(async () => { ask()?.click(); });
      expect(send).toHaveBeenCalledTimes(2);
      expect(send).toHaveBeenLastCalledWith(exact);
      expect(root.querySelector('[aria-label="Region selected"]')).toBeNull();
      expect(deps.capture).toHaveBeenCalledTimes(1);
    } finally {
      reply({ ok: false, status: "cancelled", handler: null });
      await pending;
      render(null, root);
      root.remove();
    }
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

  const reloadSameAddress = () => { pages.value = { t1: { wvId: "page-t1", loading: false, loadCompletion: 2 } }; };

  it("does not reopen an old Lasso screenshot after an observed same-address reload", async () => {
    let captured!: (result: typeof page) => void;
    deps.capture.mockImplementationOnce(() => new Promise(resolve => { captured = resolve; }));
    const starting = R.startRegionLasso("t1", deps);
    reloadSameAddress();
    captured(page);
    expect(await starting).toBe(false);
    expect(R.regionLasso.peek()).toBeNull();

    expect(await R.startRegionLasso("t1", deps)).toBe(true);
    expect(R.regionLasso.peek()).toMatchObject({ phase: "picking", page });
  });

  it("dismisses a displayed Lasso card on an observed same-address reload", async () => {
    await R.startRegionLasso("t1", deps);
    await R.finishRegion({ x: 120, y: 308, w: 620, h: 204 }, deps);
    const root = document.createElement("div");
    document.body.append(root);
    const card = () => root.querySelector('[aria-label="Region selected"]');
    try {
      await act(() => render(h(RegionLasso, {}), root));
      expect(card()).not.toBeNull();
      await act(() => { pages.value = { t1: { ...pages.peek().t1, progress: 1 } }; });
      expect(card()).not.toBeNull();
      await act(reloadSameAddress);
      expect(card()).toBeNull();
      expect(R.regionLasso.peek()).toBeNull();
    } finally { render(null, root); root.remove(); }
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

  it("keeps the Notes selection after a synchronous handoff refusal and waits for an explicit fresh read", async () => {
    await picked();
    const original = R.regionLasso.peek();
    if (original?.phase !== "picked") throw new Error("Missing picked region");
    const root = document.body.appendChild(document.createElement("div"));
    const firstText = "Synthetic fixture text";
    const nextText = "New synthetic text from the same region";
    deps.readText.mockResolvedValueOnce(firstText).mockResolvedValueOnce(nextText);
    deps.saveToNotes.mockImplementationOnce(() => { throw new Error("internal fixture handoff refusal"); });
    try {
      await act(() => render(h(RegionLasso, {}), root));
      await act(async () => { await expect(R.saveRegionText(deps)).resolves.toBeUndefined(); });
      const card = root.querySelector('[aria-label="Region selected"]');
      expect(card?.querySelector('[role="status"]')?.textContent).toBe("Couldn’t request Notes. Your selection was kept. Check Notes before trying again.");
      expect(card?.textContent).not.toContain("internal fixture handoff refusal");
      expect(R.regionLasso.peek()).toMatchObject({ phase: "picked", rect: original.rect, reading: false });
      const retained = R.regionLasso.peek();
      expect(retained?.phase === "picked" && retained.picture).toBe(original.picture);
      expect(deps.readText).toHaveBeenCalledTimes(1);
      expect(deps.saveToNotes).toHaveBeenCalledExactlyOnceWith({
        capture: { url: "https://harbourline.example/ferry", title: "Ferry", selection: firstText, app: "Browser", prefer: "clip" },
        kinFrom: "t1", kinPage: "https://harbourline.example/ferry",
      });
      await act(() => R.saveRegionText(deps));
      expect(R.regionLasso.peek()).toBeNull();
      expect(deps.capture).toHaveBeenCalledTimes(1);
      expect(deps.crop).toHaveBeenCalledTimes(1);
      expect(deps.readText).toHaveBeenCalledTimes(2);
      expect(deps.readText.mock.calls[0]).toEqual(deps.readText.mock.calls[1]);
      expect(deps.saveToNotes).toHaveBeenCalledTimes(2);
      expect(deps.saveToNotes).toHaveBeenLastCalledWith({
        capture: { url: "https://harbourline.example/ferry", title: "Ferry", selection: nextText, app: "Browser", prefer: "clip" },
        kinFrom: "t1", kinPage: "https://harbourline.example/ferry",
      });
    } finally { render(null, root); root.remove(); }
  });

  it.each(["new capture", "same-address reload"] as const)(
    "does not restore a refused Notes selection after %s", async changed => {
      await picked();
      let restarted: Promise<boolean> | undefined;
      deps.saveToNotes.mockImplementationOnce(() => {
        if (changed === "new capture") restarted = R.startRegionLasso("t1", deps);
        else reloadSameAddress();
        throw new Error("synthetic refusal after the selection changed");
      });
      await expect(R.saveRegionText(deps)).resolves.toBeUndefined();
      if (restarted) {
        expect(await restarted).toBe(true);
        expect(R.regionLasso.peek()).toMatchObject({ phase: "picking", page });
      } else expect(R.regionLasso.peek()).toBeNull();
      expect(deps.readText).toHaveBeenCalledTimes(1);
      expect(deps.saveToNotes).toHaveBeenCalledTimes(1);
    },
  );

  it("does not let another Region action interrupt a pending copy", async () => {
    await picked();
    const original = R.regionLasso.peek();
    let finishCopy!: (copied: boolean) => void;
    deps.copyImage.mockImplementationOnce(() => new Promise(resolve => { finishCopy = resolve; }));
    const copying = R.copyRegion(deps);
    try {
      await R.askAboutRegion(deps);
      await R.saveRegionText(deps);
      expect(deps.ask).not.toHaveBeenCalled();
      expect(deps.readText).not.toHaveBeenCalled();
    } finally { finishCopy(false); await copying; }
    expect(R.regionLasso.peek()).toBe(original);
    await R.saveRegionText(deps);
    expect(deps.saveToNotes).toHaveBeenCalledTimes(1);
  });

  it("does not let Copy interrupt a pending Region text read", async () => {
    await picked();
    let finishRead!: (text: string) => void;
    deps.readText.mockImplementationOnce(() => new Promise(resolve => { finishRead = resolve; }));
    const reading = R.saveRegionText(deps);
    try {
      await R.copyRegion(deps);
      expect(deps.copyImage).not.toHaveBeenCalled();
    } finally { finishRead("Ferry times"); await reading; }
    expect(deps.saveToNotes).toHaveBeenCalledTimes(1);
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
