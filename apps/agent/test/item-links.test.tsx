// @vitest-environment happy-dom
// A team item in an answer opens in its own app: only when the link is whole, only for this workspace, and by its key alone.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { installItemOpen } from "../src/ui/ItemRefLink";
import { Markdown } from "../src/ui/markdown";

const root = document.body.appendChild(document.createElement("div"));
const openItem = vi.fn(), toastError = vi.fn();
const CONTEXT = { account: "acc", org: "o1", workspace: "acc/w1", project: "p9" };
const host = { mini: { context: CONTEXT, shared: { openItem }, ui: { toast: toastError, toastError } } } as never;
const LINK = "mini://open?app=dev.mini.canvas&view=main&item=Plan%20%28v2%29&ws=w1&prj=p1";
let stop = () => {};
beforeEach(() => { stop = installItemOpen(host); openItem.mockClear(); toastError.mockClear(); });
afterEach(async () => { await act(() => render(null, root)); stop(); });
const show = async (text: string, inert = false) => { await act(() => render(<Markdown text={text} inert={inert} />, root)); return [...root.querySelectorAll<HTMLElement>("[data-team-item]")]; };

it("opens the item by click and by Enter, in the place the link names", async () => {
  const [a] = await show(`Ben kept [**Launch** plan](${LINK}) on the shelf.`);
  expect([a.textContent, a.getAttribute("role"), a.tabIndex, a.title]).toEqual(["Launch plan", "link", 0, "Open in Canvas"]);
  a.click();
  a.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  a.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }));
  const asked = { app: "dev.mini.canvas", key: "Plan (v2)", context: { account: "acc", org: "o1", workspace: "acc/w1", project: "p1" } };
  expect(openItem.mock.calls).toEqual([[asked], [asked]]);
  // A link to the workspace itself does not open in the project the person is in.
  const [w] = await show("[Notes](mini://open?app=dev.mini.notes&item=n1&ws=w1)");
  w.click();
  expect(openItem.mock.lastCall).toEqual([{ app: "dev.mini.notes", key: "n1", context: { account: "acc", org: "o1", workspace: "acc/w1" } }]);
});

it("names one that stands bare in the text", async () => {
  const at = await show(`Look at ${LINK}, then rest.`);
  expect(at.map((x) => x.textContent)).toEqual(["An item in Canvas"]);
  expect(root.textContent).toContain("Look at An item in Canvas, then rest.");
  expect((await show(`[${LINK}](${LINK})`)).map((x) => x.textContent)).toEqual(["An item in Canvas"]);
});

it("says so when the item is in another workspace, and opens nothing", async () => {
  const [a] = await show(`[Plan](${LINK.replace("ws=w1", "ws=w2")})`);
  a.click();
  expect(openItem).not.toHaveBeenCalled();
  expect(toastError.mock.lastCall?.[0]).toMatch(/another workspace/);
});

it("leaves everything else as words: another Mini link, one with more in it, a teammate's answer", async () => {
  for (const href of ["mini://open?app=dev.mini.canvas&view=main&run=1", `${LINK}&run=1`, "mini://settings", "javascript:alert(1)"]) {
    expect(await show(`[Plan](${href})`), href).toEqual([]);
    expect(root.textContent?.trim()).toBe("Plan");
    expect(root.querySelector("a")).toBeNull();
  }
  expect(await show(`[Plan](${LINK})`, true)).toEqual([]);
  expect(root.textContent?.trim()).toBe("Plan");
});
