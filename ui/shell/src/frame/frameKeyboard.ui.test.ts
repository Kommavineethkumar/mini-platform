// @vitest-environment happy-dom
// Keyboard places in the frame's own surfaces: the layout editor's question gives focus back, a row or a Look that leaves hands
// focus to what is beside it, and Undo in the Material tray keeps the keyboard in the tray.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { finishedRuns } from "../state/agentAttention";
import { inboxOpen } from "../state/inbox";
import { askingDiscard } from "../state/layoutEdit";
import { must } from "../testSupport";
import { FrameInbox } from "./Inbox";
import { DiscardDialog } from "./layoutEdit/SaveDialog";

vi.mock("../state/inbox", async (orig) => ({ ...(await orig<typeof import("../state/inbox")>()), wireInbox: vi.fn(), refreshInbox: vi.fn(async () => {}) }));

let root: HTMLElement;
let opener: HTMLButtonElement;
beforeEach(() => {
  root = document.createElement("div"); opener = document.createElement("button"); document.body.append(opener, root); opener.focus();
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
});
afterEach(() => { act(() => { inboxOpen.value = false; finishedRuns.value = []; render(null, root); }); root.remove(); opener.remove(); vi.restoreAllMocks(); });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

it("Keep editing gives the keyboard back to where the question came up", async () => {
  act(() => render(h(DiscardDialog, {}), root));
  await settle();
  expect(root.contains(document.activeElement)).toBe(true);
  act(() => must([...root.querySelectorAll("button")].find((b) => b.textContent === "Keep editing")).click());
  expect(askingDiscard.value).toBe(false);
  act(() => render(null, root));
  expect(document.activeElement).toBe(opener);
});

it("dismissing a finished run in the inbox leaves the keyboard on the next one", async () => {
  finishedRuns.value = ["a", "b"].map((appId, i) => ({ appId, name: appId, at: Date.now() - i * 1000 })) as never;
  act(() => render(h(FrameInbox, {}), root));
  act(() => { inboxOpen.value = true; });
  await settle();
  act(() => must([...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent?.startsWith("Agents"))).click());
  const dismiss = () => [...document.querySelectorAll<HTMLButtonElement>(".inbox button")].filter((b) => b.textContent === "Dismiss");
  expect(dismiss()).toHaveLength(2);
  act(() => { must(dismiss()[0]).focus(); must(dismiss()[0]).click(); });
  await settle();
  expect(dismiss()).toHaveLength(1);
  expect(document.activeElement).toBe(dismiss()[0]);
});
