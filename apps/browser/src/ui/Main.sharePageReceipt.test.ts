import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { IntentResult } from "@mini/types";
import type { Tab } from "../core/types";

vi.mock("../mini", async (orig) => ({ ...(await orig<typeof import("../mini")>()), standalone: false }));
vi.mock("../pages", async (orig) => ({ ...(await orig<typeof import("../pages")>()), startPageEffects: () => [] }));
vi.mock("../state", async (orig) => ({ ...(await orig<typeof import("../state")>()), refreshTabs: async () => {} }));

import { Main } from "./Main";
import { ready as init, mini } from "../mini";
import { toasts } from "../live";
import { pages } from "../pages";
import { tabs } from "../state";

const source: Tab = {
  id: "share-fixture", url: "https://share-receipt.fixture.invalid/page", title: "Fixture page for sharing",
  pinned: false, private: false, agent: false, lastActive: 1,
};
let root: HTMLDivElement;
const press = async (button: HTMLButtonElement | undefined | null) => {
  if (!button) throw new Error("Missing Send to… control");
  await act(async () => { button.click(); });
};
const share = async () => {
  await press(root.querySelector<HTMLButtonElement>('button[aria-label="More"]'));
  // Send to… waits behind "More…" in the menu.
  await press([...document.querySelectorAll<HTMLButtonElement>('[aria-label="More"] [role="menuitem"]')].find(button => button.textContent?.includes("More…")));
  await press([...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
    .find(button => button.textContent?.trim() === "Send to…"));
};

beforeEach(async () => {
  await init();
  root = document.createElement("div");
  document.body.append(root);
  toasts.value = [];
  tabs.value = { ...tabs.peek(), tabs: [source], activeId: source.id };
  pages.value = { [source.id]: { loading: false, loadStart: 1, loadCompletion: 1 } };
  await act(() => { render(h(Main, {}), root); });
});
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  pages.value = {};
  toasts.value = [];
  vi.restoreAllMocks();
});

it.each([
  { status: "none", message: "No Mini app is available to share this page." },
  { status: "denied", message: "Browser wasn’t allowed to share this page." },
  { status: "error", message: "Browser couldn’t share this page." },
  { status: "cancelled", message: null },
  { status: "pending", message: null },
] as const)("reports an honest Send to… result ($status)", async ({ status, message }) => {
  const send = vi.spyOn(mini.intents, "send").mockResolvedValueOnce({ ok: false, handler: null, status });
  await share();
  expect(send).toHaveBeenCalledExactlyOnceWith({ intent: "share.url", choose: true, data: { url: source.url, title: source.title, back: { view: "main", params: { url: source.url } } } });
  const notice = root.querySelector(".quiet-toast");
  expect(notice?.textContent ?? null).toBe(message);
});

it("does not show an older Share error after the same tab changes document", async () => {
  let finish!: (value: IntentResult) => void;
  const pending = new Promise<IntentResult>(resolve => { finish = resolve; });
  const result: IntentResult = { ok: false, handler: null, status: "error", error: { code: "internal", message: "Synthetic old failure" } };
  const send = vi.spyOn(mini.intents, "send").mockReturnValueOnce(pending);
  try {
    await share();
    await act(async () => {
      pages.value = { [source.id]: { loading: false, loadStart: 2, loadCompletion: 2 } };
      finish(result);
      await pending;
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(root.querySelector(".quiet-toast")).toBeNull();
  } finally { finish(result); }
});
