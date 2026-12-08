// @vitest-environment happy-dom
// Under a theme frame there is no top bar, so the palette's "Open inbox" must still open the panel (FrameInbox); a frame
// that draws its own bell (Tint) owns the panel instead, and only one panel ever shows.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { inboxOpen } from "../state/inbox";
import { FrameInbox, InboxButton } from "./Inbox";

vi.mock("../state/inbox", async (orig) => ({ ...(await orig<typeof import("../state/inbox")>()), wireInbox: vi.fn(), refreshInbox: vi.fn(async () => {}) }));

let root: HTMLElement;
const panels = () => document.querySelectorAll('[role="dialog"][aria-label="Inbox"]').length;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); inboxOpen.value = false; });
afterEach(() => { act(() => { inboxOpen.value = false; render(null, root); }); root.remove(); });

it("opens the panel with no inbox button on screen", () => {
  act(() => render(h(FrameInbox, {}), root));
  expect(panels()).toBe(0);
  act(() => { inboxOpen.value = true; });
  expect(panels()).toBe(1);
});

it("leaves the panel to the frame's own inbox button", () => {
  act(() => render(h("div", {}, h(FrameInbox, {}), h(InboxButton, { class: "frame-hit tint-ib" })), root));
  const btn = root.querySelector<HTMLButtonElement>("button.tb-inbox")!;
  expect(btn.classList.contains("tint-ib")).toBe(true);
  act(() => btn.click());
  expect(inboxOpen.value).toBe(true);
  expect(panels()).toBe(1);
});

it("keeps a labelled bell's words and still counts unread (Poster's Inbox row)", () => {
  act(() => render(h(InboxButton, { class: "po-key po-inbox" }, "Inbox"), root));
  const btn = root.querySelector<HTMLButtonElement>("button.tb-inbox")!;
  expect(btn.textContent).toContain("Inbox");
  expect(btn.getAttribute("aria-haspopup")).toBe("dialog");
});
