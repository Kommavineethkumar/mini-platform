import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./mini", () => ({ mini: { intents: { send: vi.fn() }, ui: { toastError: vi.fn() } } }));
vi.mock("./pages", async () => {
  const { signal } = await import("@preact/signals");
  return { capturePageRect: vi.fn(), evalIn: vi.fn(), pageContainerRect: vi.fn(), pages: signal({}) };
});
vi.mock("./live", () => ({ quietToast: vi.fn() }));
vi.mock("./integrations", () => ({ pageActionChanged: "The page or workspace changed. Select the content again." }));
vi.mock("./regionLasso", () => ({ copyPng: vi.fn() }));
vi.mock("./saveText", () => ({ saveBlob: vi.fn() }));
vi.mock("./state", async () => {
  const { signal } = await import("@preact/signals");
  return { tabs: signal({ activeId: "", tabs: [] }) };
});

const { addPageImageToChat, sendPageImage, copyPageImage, savePageImage, readPageImage } = await import("./pageImage");
import type { PageImage } from "./core/pageImage";
import type { Rect, RegionAsk } from "./core/regionLasso";
type Deps = NonNullable<Parameters<typeof copyPageImage>[3]>;

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==";
const hit = { srcUrl: "https://cdn.example/a/harbour-door.jpg" };
const point = { x: 120, y: 340 };
const answer = (extra: Record<string, unknown> = {}) => JSON.stringify({ ok: true, data: `data:image/png;base64,${PNG}`, ...extra });
const tainted = (visible: boolean) => JSON.stringify({ ok: false, reason: "tainted", rect: { x: 100, y: 300, w: 400, h: 200 }, visible });

type State = { url: string; zoom: number; loadCompletion: number; title: string; private?: boolean; agent?: boolean };
let state: State | null;
const change = (patch: Partial<State>) => { if (state) state = { ...state, ...patch }; };
const deps = {
  moment: vi.fn((tabId: string) => state && { tabId, url: state.url, zoom: state.zoom, visit: { wvId: "wv1", loadStart: 1, loadCompletion: state.loadCompletion } }),
  tab: vi.fn(() => state ?? undefined),
  read: vi.fn(async (_tabId: string, _script: string): Promise<unknown> => answer()),
  bounds: vi.fn(() => ({ x: 50, y: 80, w: 1000, h: 600 })),
  capture: vi.fn(async (_tabId: string, _rect: Rect, _maxSide?: number): Promise<{ mediaType: "image/png"; data: string } | null> => ({ mediaType: "image/png", data: PNG })),
  copy: vi.fn(async (_picture: PageImage) => true),
  save: vi.fn((_name: string, _bytes: Uint8Array<ArrayBuffer>, _mime: string) => true),
  ask: vi.fn(async (_data: RegionAsk): Promise<{ ok: boolean; status?: string; error?: { message?: string } }> => ({ ok: true })),
  send: vi.fn(async (_picture: PageImage, _about: { url: string; title: string }): Promise<boolean | null> => true),
  note: vi.fn(), fail: vi.fn(),
} satisfies Deps;

beforeEach(() => {
  state = { url: "https://harbourline.example/news", zoom: 1, loadCompletion: 1, title: "Harbour news" };
  for (const f of Object.values(deps)) f.mockClear();
  deps.read.mockImplementation(async () => answer());
  deps.capture.mockImplementation(async () => ({ mediaType: "image/png", data: PNG }));
  deps.copy.mockImplementation(async () => true);
  deps.save.mockImplementation(() => true);
  deps.ask.mockImplementation(async () => ({ ok: true }));
});

describe("copy image", () => {
  it("copy_writes_png_to_the_clipboard_and_toasts", async () => {
    await copyPageImage("t1", hit, point, deps);
    expect(deps.copy).toHaveBeenCalledWith({ mediaType: "image/png", data: PNG });
    expect(deps.note).toHaveBeenCalledWith("Image copied");
    expect(deps.fail).not.toHaveBeenCalled();
    expect(deps.read.mock.calls[0]?.[1]).toContain("8192");
  });

  it("copy_failure_toasts_the_clipboard_line", async () => {
    deps.copy.mockImplementation(async () => false);
    await copyPageImage("t1", hit, point, deps);
    expect(deps.fail).toHaveBeenCalledWith("Browser could not copy to the clipboard.");
    expect(deps.note).not.toHaveBeenCalled();
  });

  it("tainted_and_fully_visible_falls_back_to_capture_and_says_as_shown", async () => {
    deps.read.mockImplementation(async () => tainted(true));
    await copyPageImage("t1", hit, point, deps);
    expect(deps.capture).toHaveBeenCalledWith("t1", { x: 150, y: 380, w: 400, h: 200 }, 8192);
    expect(deps.copy).toHaveBeenCalledWith({ mediaType: "image/png", data: PNG });
    expect(deps.note).toHaveBeenCalledWith("Copied as shown on the page");
  });

  it("tainted_and_partly_hidden_asks_to_scroll_it_into_view", async () => {
    deps.read.mockImplementation(async () => tainted(false));
    await copyPageImage("t1", hit, point, deps);
    expect(deps.capture).not.toHaveBeenCalled();
    expect(deps.copy).not.toHaveBeenCalled();
    expect(deps.fail).toHaveBeenCalledWith("Couldn't read this image. Scroll it fully into view and try again, or open it in a new tab.");
  });

  it("tainted_in_a_zoomed_tab_does_not_capture", async () => {
    change({ zoom: 1.25 });
    deps.read.mockImplementation(async () => tainted(true));
    await copyPageImage("t1", hit, point, deps);
    expect(deps.capture).not.toHaveBeenCalled();
    expect(deps.fail).toHaveBeenCalledTimes(1);
  });

  it("a_capture_that_fails_gives_the_unreadable_line", async () => {
    deps.read.mockImplementation(async () => tainted(true));
    deps.capture.mockImplementation(async () => null);
    await copyPageImage("t1", hit, point, deps);
    expect(deps.fail).toHaveBeenCalledWith(expect.stringContaining("Couldn't read this image"));
    expect(deps.copy).not.toHaveBeenCalled();
  });

  it("an_image_that_has_not_loaded_says_to_wait", async () => {
    deps.read.mockImplementation(async () => JSON.stringify({ ok: false, reason: "unloaded", rect: { x: 1, y: 1, w: 9, h: 9 }, visible: true }));
    await copyPageImage("t1", hit, point, deps);
    expect(deps.capture).not.toHaveBeenCalled();
    expect(deps.fail).toHaveBeenCalledWith("This image hasn't loaded yet. Wait a moment and try again.");
  });

  it("a_page_that_cannot_be_read_gives_the_unreadable_line", async () => {
    deps.read.mockImplementation(async () => { throw new Error("unsupported_role"); });
    await copyPageImage("t1", hit, point, deps);
    expect(deps.fail).toHaveBeenCalledWith(expect.stringContaining("Couldn't read this image"));
  });

  it("a_data_picture_is_copied_with_its_own_type_and_no_script", async () => {
    await copyPageImage("t1", { srcUrl: `data:image/gif;base64,${PNG}` }, point, deps);
    expect(deps.read).not.toHaveBeenCalled();
    expect(deps.copy).toHaveBeenCalledWith({ mediaType: "image/gif", data: PNG });
  });

  it("tab_changed_during_read_does_nothing_and_says_the_page_changed", async () => {
    deps.read.mockImplementation(async () => { change({ url: "https://harbourline.example/other" }); return answer(); });
    await copyPageImage("t1", hit, point, deps);
    expect(deps.copy).not.toHaveBeenCalled();
    expect(deps.note).toHaveBeenCalledWith("The page or workspace changed. Select the content again.");
  });

  it("a_reload_during_the_read_counts_as_a_change", async () => {
    deps.read.mockImplementation(async () => { change({ loadCompletion: 2 }); return answer(); });
    await savePageImage("t1", hit, point, deps);
    expect(deps.save).not.toHaveBeenCalled();
    expect(deps.note).toHaveBeenCalledWith("The page or workspace changed. Select the content again.");
  });

  it("a_closed_tab_does_nothing", async () => {
    state = null;
    await copyPageImage("t1", hit, point, deps);
    expect(deps.read).not.toHaveBeenCalled();
    expect(deps.copy).not.toHaveBeenCalled();
  });

  it("works_on_a_private_tab_and_stores_nothing", async () => {
    change({ private: true });
    await copyPageImage("t1", hit, point, deps);
    expect(deps.copy).toHaveBeenCalled();
    expect(deps.ask).not.toHaveBeenCalled();
  });
});

describe("save image", () => {
  it("save_hands_a_named_png_to_the_frame_download", async () => {
    await savePageImage("t1", hit, point, deps);
    expect(deps.save).toHaveBeenCalledTimes(1);
    const [name, bytes, mime] = deps.save.mock.calls[0] ?? [];
    expect(name).toBe("harbour-door.png");
    expect(mime).toBe("image/png");
    expect([...(bytes?.slice(0, 4) ?? [])]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    expect(deps.note).toHaveBeenCalledWith("Image saved to Downloads");
  });

  it("save_refused_by_frame_says_couldnt_save", async () => {
    deps.save.mockImplementation(() => false);
    await savePageImage("t1", hit, point, deps);
    expect(deps.fail).toHaveBeenCalledWith("Couldn't save the image.");
    expect(deps.note).not.toHaveBeenCalled();
  });

  it("a_saved_data_gif_keeps_its_type_and_name", async () => {
    await savePageImage("t1", { srcUrl: `data:image/gif;base64,${PNG}` }, point, deps);
    const [name, , mime] = deps.save.mock.calls[0] ?? [];
    expect([name, mime]).toEqual(["image.gif", "image/gif"]);
  });

  it("a_cross_origin_save_says_as_shown", async () => {
    deps.read.mockImplementation(async () => tainted(true));
    await savePageImage("t1", hit, point, deps);
    expect(deps.note).toHaveBeenCalledWith("Saved as shown on the page");
  });

  it("a_picture_over_the_cap_says_it_is_too_large", async () => {
    deps.read.mockImplementation(async () => answer({ data: `data:image/png;base64,${"A".repeat(8 * 1024 * 1024 + 4)}` }));
    await savePageImage("t1", hit, point, deps);
    expect(deps.save).not.toHaveBeenCalled();
    expect(deps.fail).toHaveBeenCalledWith(expect.stringContaining("too large"));
  });
});

describe("send image to an app", () => {
  it("send_gives_the_picture_and_the_page_it_is_on", async () => {
    await sendPageImage("t1", hit, point, deps);
    expect(deps.send).toHaveBeenCalledExactlyOnceWith({ mediaType: "image/png", data: PNG }, { url: "https://harbourline.example/news", title: "Harbour news" });
    expect(deps.fail).not.toHaveBeenCalled();
  });
  it("send_refuses_private_and_agent_tabs_and_reads_nothing", async () => {
    for (const extra of [{ private: true }, { private: false, agent: true }]) { change(extra); await sendPageImage("t1", hit, point, deps); }
    expect(deps.read).not.toHaveBeenCalled();
    expect(deps.send).not.toHaveBeenCalled();
    expect(deps.note).toHaveBeenCalledTimes(2);
  });
  it("send_sends_nothing_when_the_tab_moved_on_and_says_when_the_picture_cannot_be_drawn", async () => {
    deps.read.mockImplementationOnce(async () => { change({ url: "https://harbourline.example/other" }); return answer(); });
    await sendPageImage("t1", hit, point, deps);
    expect(deps.send).not.toHaveBeenCalled();
    deps.send.mockResolvedValueOnce(null);
    await sendPageImage("t1", hit, point, deps);
    expect(deps.fail).toHaveBeenCalledExactlyOnceWith("The image could not be opened to send it.");
  });
});

describe("add to chat", () => {
  it("add_to_chat_sends_ask_agent_with_image_and_cites_the_page", async () => {
    await addPageImageToChat("t1", hit, point, deps);
    expect(deps.read.mock.calls[0]?.[1]).toContain("1568");
    const sent = deps.ask.mock.calls[0]?.[0];
    expect(sent?.prompt).toBe("");
    expect(sent?.attachments[0]).toMatchObject({ kind: "image", mediaType: "image/png", data: PNG });
    expect(sent?.attachments[1]).toMatchObject({ kind: "text", url: "https://harbourline.example/news" });
    expect(deps.fail).not.toHaveBeenCalled();
  });

  it("add_to_chat_draws_a_data_picture_so_the_page_scales_it_to_the_agent_side", async () => {
    await addPageImageToChat("t1", { srcUrl: `data:image/gif;base64,${PNG}` }, point, deps);
    expect(deps.read).toHaveBeenCalledTimes(1);
    expect(deps.read.mock.calls[0]?.[1]).toContain("1568");
    expect(deps.ask.mock.calls[0]?.[0]?.attachments[0]).toMatchObject({ kind: "image", mediaType: "image/png" });
  });

  it("add_to_chat_refuses_private_and_agent_tabs_and_sends_nothing", async () => {
    for (const extra of [{ private: true }, { agent: true }]) {
      change(extra);
      await addPageImageToChat("t1", hit, point, deps);
    }
    expect(deps.read).not.toHaveBeenCalled();
    expect(deps.ask).not.toHaveBeenCalled();
    expect(deps.note).toHaveBeenCalledTimes(2);
  });

  it("add_to_chat_shows_the_agents_reason_and_does_not_retry", async () => {
    deps.ask.mockImplementation(async () => ({ ok: false, error: { message: "Agent is busy." } }));
    await addPageImageToChat("t1", hit, point, deps);
    expect(deps.fail).toHaveBeenCalledWith("Agent is busy.");
    expect(deps.ask).toHaveBeenCalledTimes(1);
  });

  it("a_pending_or_cancelled_handoff_shows_no_error", async () => {
    for (const status of ["pending", "cancelled"]) {
      deps.ask.mockImplementation(async () => ({ ok: false, status }));
      await addPageImageToChat("t1", hit, point, deps);
    }
    expect(deps.fail).not.toHaveBeenCalled();
  });

  it("a_handoff_that_throws_says_to_check_agent", async () => {
    deps.ask.mockImplementation(async () => { throw new Error("boom"); });
    await addPageImageToChat("t1", hit, point, deps);
    expect(deps.fail).toHaveBeenCalledWith(expect.stringContaining("Check Agent"));
  });

  it("a_tainted_picture_is_attached_as_shown", async () => {
    deps.read.mockImplementation(async () => tainted(true));
    await addPageImageToChat("t1", hit, point, deps);
    expect(deps.capture).toHaveBeenCalledWith("t1", expect.anything(), 1568);
    const sent = deps.ask.mock.calls[0]?.[0];
    expect(JSON.stringify(sent?.attachments[1])).toContain("as the person sees it");
  });
});

describe("reading the picture", () => {
  it("only_a_tainted_picture_falls_back_to_the_screen", async () => {
    const was = { tabId: "t1", url: state?.url ?? "", zoom: 1, visit: { wvId: "wv1", loadStart: 1, loadCompletion: 1 } };
    deps.read.mockImplementation(async () => JSON.stringify({ ok: false, reason: "missing" }));
    expect(await readPageImage(was, hit, point, { maxSide: 8192, cap: 0, maxB64: 1000 }, deps)).toEqual({ read: { ok: false, reason: "missing" }, asShown: false });
    expect(deps.capture).not.toHaveBeenCalled();
  });
});
