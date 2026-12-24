// Right-click an image (docs/dev/SIMPLE_FIRST.md): Copy image, Save image and Add to chat sit at rest; the address rows wait under
// "More…". The page menu keeps to its budget on an image.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";

const pages = signal<Record<string, Record<string, unknown>>>({});
const tabs = signal<{ activeId: string; tabs: Record<string, unknown>[] }>({ activeId: "a", tabs: [] });
const copyPageImage = vi.fn(), savePageImage = vi.fn(), addPageImageToChat = vi.fn();
const openTab = vi.fn(), copyText = vi.fn(), quietToast = vi.fn();
vi.mock("../pages", () => ({ pages, evalIn: vi.fn(), control: vi.fn(), inspectTab: vi.fn(), reopenTab: vi.fn() }));
vi.mock("../state", () => ({ tabs, settings: { value: {} } }));
vi.mock("../mini", () => ({ mini: { context: { workspace: "w" }, intents: { send: vi.fn() } } }));
vi.mock("../live", () => ({ quietToast }));
vi.mock("../tabActions", () => ({ copyText, openTab, splitTab: vi.fn() }));
vi.mock("../shell", () => ({ postShell: vi.fn() }));
vi.mock("../siteLayoutLive", () => ({ editSite: vi.fn(), revertSite: vi.fn(), siteEditCount: () => 0 }));
vi.mock("../pageImage", () => ({ copyPageImage, savePageImage, addPageImageToChat }));
vi.mock("./common", () => ({ Popup: ({ children }: { children: preact.ComponentChildren }) => h("div", {}, children) }));
const { PageContextMenu } = await import("./PageContextMenu");
const { capturePageActionSource } = await import("../integrations");
const { engines } = await import("../engines/registry");

const tab = { id: "a", url: "https://harbourline.example/news", title: "Harbour", private: false, agent: false };
const image = { srcUrl: "https://cdn.example/door.jpg", mediaType: "image" };
let root: HTMLDivElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.append(root);
  tabs.value = { activeId: "a", tabs: [tab] };
  pages.value = { a: { adapter: "system", engine: "system", wvId: "wv1", loadCompletion: 1 } };
  engines.value = [];
  for (const f of [copyPageImage, savePageImage, addPageImageToChat, openTab, copyText, quietToast]) f.mockClear();
});
afterEach(() => { render(null, root); root.remove(); });

const rows = () => [...root.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const labels = () => rows().map((b) => b.textContent?.trim() ?? "");
const row = (label: string) => rows().find((b) => b.textContent?.trim() === label);
const show = (hit: Record<string, unknown> = image, pageX = 120, pageY = 340) => {
  const source = capturePageActionSource("a") as NonNullable<ReturnType<typeof capturePageActionSource>>;
  act(() => render(h(PageContextMenu, { menu: { tabId: "a", source, x: 10, y: 10, pageX, pageY, hit }, onClose: vi.fn() }), root));
};
const more = () => act(() => { row("More…")?.click(); });

it("image_hit_shows_copy_save_and_add_to_chat_within_ten_rows", () => {
  show();
  expect(labels()).toEqual(["Back", "Forward", "Reload", "Copy image", "Save image", "Add to chat", "Send image to…", "Add image to collection…", "Ask the agent about this page", "More…"]);
  expect(labels().length).toBeLessThanOrEqual(10);
});

it("open_image_and_copy_image_address_wait_under_more", () => {
  show();
  expect(row("Open image in new tab")).toBeUndefined();
  expect(row("Copy image address")).toBeUndefined();
  more();
  expect(row("Open image in new tab")).toBeDefined();
  expect(row("Copy image address")).toBeDefined();
});

it("private_and_agent_tabs_hide_add_to_chat", () => {
  for (const extra of [{ private: true }, { agent: true }]) {
    tabs.value = { activeId: "a", tabs: [{ ...tab, ...extra }] };
    show();
    expect(row("Copy image")).toBeDefined();
    expect(row("Save image")).toBeDefined();
    expect(row("Add to chat")).toBeUndefined();
    expect(row("Send image to…")).toBeUndefined();
    act(() => render(null, root));
  }
});

it("each_image_row_acts_on_the_point_that_was_right_clicked", async () => {
  show(image, 120.5, 340);
  await act(async () => { row("Copy image")?.click(); });
  expect(copyPageImage).toHaveBeenCalledExactlyOnceWith("a", { srcUrl: image.srcUrl }, { x: 120.5, y: 340 });
  act(() => render(null, root));
  show(image, 120.5, 340);
  await act(async () => { row("Save image")?.click(); });
  expect(savePageImage).toHaveBeenCalledExactlyOnceWith("a", { srcUrl: image.srcUrl }, { x: 120.5, y: 340 });
  act(() => render(null, root));
  show(image, 120.5, 340);
  await act(async () => { row("Add to chat")?.click(); });
  expect(addPageImageToChat).toHaveBeenCalledExactlyOnceWith("a", { srcUrl: image.srcUrl }, { x: 120.5, y: 340 });
});

it("two_presses_in_a_row_run_one_action", async () => {
  show();
  await act(async () => { row("Copy image")?.click(); row("Save image")?.click(); });
  expect(copyPageImage).toHaveBeenCalledTimes(1);
  expect(savePageImage).not.toHaveBeenCalled();
});

it("data_and_blob_images_show_copy_and_save_but_not_open_in_new_tab", () => {
  for (const srcUrl of ["blob:https://harbourline.example/6c1f", "data:image/png;base64,iVBORw0KGgo="]) {
    show({ srcUrl, mediaType: "image" });
    expect(row("Copy image")).toBeDefined();
    expect(row("Save image")).toBeDefined();
    more();
    expect(row("Open image in new tab")).toBeUndefined();
    expect(row("Copy image address")).toBeUndefined();
    act(() => render(null, root));
  }
});

it("no_image_hit_keeps_the_plain_menu_as_it_was_seven_rows_or_fewer", () => {
  show({});
  expect(labels()).toEqual(["Back", "Forward", "Reload", "Ask the agent about this page", "More…"]);
  show({ srcUrl: "https://cdn.example/clip.mp4", mediaType: "video" });
  expect(row("Copy image")).toBeUndefined();
});

it("an_engine_that_cannot_read_the_page_keeps_the_address_rows_and_no_image_rows", () => {
  pages.value = { a: { adapter: "system", engine: "system", loadCompletion: 1 } };
  show();
  expect(row("Copy image")).toBeUndefined();
  expect(row("Save image")).toBeUndefined();
  expect(row("Add to chat")).toBeUndefined();
  more();
  expect(row("Open image in new tab")).toBeDefined();
});

describe("a picture inside a link", () => {
  const linked = { ...image, linkUrl: "https://harbourline.example/6c1f" };
  const linkRows = ["Preview link", "Open link in new tab", "Copy link address"];

  it("counts_the_top_level_rows_for_a_plain_image_a_linked_image_and_a_linked_image_with_a_selection", () => {
    show(image);
    expect(labels().length).toBeLessThanOrEqual(10);
    show(linked);
    expect(labels().length).toBeLessThanOrEqual(10);
    show({ ...linked, selectionText: "door" });
    expect(labels().length).toBeLessThanOrEqual(10);
  });

  it("keeps_the_image_rows_and_the_most_used_link_row_at_rest", () => {
    show(linked);
    for (const l of ["Copy image", "Save image", "Add to chat", "Open link in new tab"]) expect(row(l)).toBeDefined();
    expect(row("Preview link")).toBeUndefined();
    expect(row("Copy link address")).toBeUndefined();
  });

  it("with_a_selection_every_link_row_waits_under_more", () => {
    show({ ...linked, selectionText: "door" });
    for (const l of linkRows) expect(row(l)).toBeUndefined();
    expect(row("Copy")).toBeDefined();
  });

  it("every_folded_link_row_stays_reachable_under_more", () => {
    for (const hit of [linked, { ...linked, selectionText: "door" }]) {
      show(hit);
      more();
      for (const l of [...linkRows, "Open link in split pane"]) expect(row(l)).toBeDefined();
      act(() => render(null, root));
    }
  });

  it("a_plain_link_without_a_picture_keeps_all_three_link_rows_at_rest", () => {
    show({ linkUrl: "https://harbourline.example/6c1f" });
    for (const l of linkRows) expect(row(l)).toBeDefined();
  });
});
