// @vitest-environment happy-dom
// The install dialog's first screen asks who the app is for, as the vision does; an update still names the app.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { InstallFlow, useReviewConfirmation, type InstallTarget } from "../library/InstallFlow";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });

const mount = (target: InstallTarget) => act(() => render(h(InstallFlow, { target, tree: undefined, onDone: () => {}, onClose: () => {}, toast: () => {} }), root));

it("asks who a new install is for and names the app in the sub line", () => {
  mount({ source: { catalog: "dev.test.term" }, name: "Terminal Buddy" });
  const text = document.body.textContent ?? "";
  expect(text).toContain("Who is this for?");
  expect(text).toContain("Pick where Terminal Buddy lives.");
  expect(text).not.toContain("Install Terminal Buddy");
});

it("offers Continue and Cancel on that screen", () => {
  mount({ source: { catalog: "dev.test.term" }, name: "Terminal Buddy" });
  const labels = [...document.body.querySelectorAll("button")].map((b) => b.textContent);
  expect(labels).toContain("Continue");
  expect(labels).toContain("Cancel");
});

it("dispatches one same-frame install review confirmation and retires its late completion on close", async () => {
  type Receipt = Awaited<ReturnType<typeof api.confirmInstall>>;
  let resolve = (_receipt: Receipt): void => {};
  const pending = new Promise<Receipt>(finish => { resolve = finish; });
  const confirm = vi.spyOn(api, "confirmInstall").mockReturnValue(pending);
  const onDone = vi.fn();
  function Review({ id }: { id: string }) {
    const { confirm: submit } = useReviewConfirmation(id, false, onDone);
    return h("button", { onClick: () => void submit([]) }, "Install reviewed app");
  }
  const open = (id: string) => act(() => render(h(Review, { id, key: id }), root));
  const button = () => {
    const found = root.querySelector("button");
    if (!found) throw new Error("Missing review action");
    return found;
  };
  await open("old-review");
  const old = button();
  await act(() => { old.click(); old.click(); });
  expect(confirm).toHaveBeenCalledExactlyOnceWith("old-review", []);
  await act(() => render(null, root));
  const receipt = { status: "installed", app: { version: "2.0.0" } } as Receipt;
  await act(async () => { resolve(receipt); await pending; });
  expect(onDone).not.toHaveBeenCalled();

  await open("new-review");
  confirm.mockResolvedValue(receipt);
  await act(async () => { button().click(); });
  expect(confirm).toHaveBeenLastCalledWith("new-review", []);
  expect(onDone).toHaveBeenCalledExactlyOnceWith(receipt.app, []);
});
