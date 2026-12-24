// @vitest-environment happy-dom
// What the person sent somewhere has their next key: focus goes to the view it opened, once that view is the one in front.
import { signal } from "@preact/signals";
import { afterEach, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({ focused: null as unknown as { value: { id: string; appId: string } | null } }));
vi.mock("../state/store", async () => { store.focused = signal(null); return { focused: store.focused }; });
const { focusOpened } = await import("./focusKeeper");

const settle = (ms = 80) => new Promise((r) => setTimeout(r, ms));
afterEach(() => { document.body.replaceChildren(); store.focused.value = null; });

it("waits for the app's view to come to the front, then focuses its frame", async () => {
  document.body.innerHTML = '<button id="b">x</button><section class="pane" id="pane-r"><iframe data-item="r"></iframe></section>';
  store.focused.value = { id: "n", appId: "dev.mini.notes" };
  document.getElementById("b")?.focus();
  focusOpened("dev.mini.remote");
  await settle();
  expect(document.activeElement?.id).toBe("b");
  store.focused.value = { id: "r", appId: "dev.mini.remote" };
  await settle();
  expect(document.activeElement?.getAttribute("data-item")).toBe("r");
});

it("leaves focus alone when the view never comes to the front here (it opened in another window)", async () => {
  document.body.innerHTML = '<button id="b">x</button>';
  document.getElementById("b")?.focus();
  focusOpened("dev.mini.remote", Date.now() + 50);
  await settle(150);
  store.focused.value = { id: "r", appId: "dev.mini.remote" };
  await settle();
  expect(document.activeElement?.id).toBe("b");
});
