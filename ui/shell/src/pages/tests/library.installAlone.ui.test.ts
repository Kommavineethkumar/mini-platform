// @vitest-environment happy-dom
// Installing from the Library on a Mini with one workspace of the person's own: nobody else could be meant, so "Who is this
// for?" is not asked, and one question stands before the install. With a second workspace, or a team, it still is.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ContextsTree } from "@mini/types";
import { api } from "../../api/client";
import { InstallFlow, type InstallTarget } from "../library/InstallFlow";

let root: HTMLElement;
const onClose = vi.fn();
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); onClose.mockReset(); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });

const tree = (...names: string[]) => ({ active: { workspace: "ws0" }, local: names.map((name, i) => ({ id: `ws${i}`, name, projects: [] })), accounts: [] }) as unknown as ContextsTree;
const source = { kind: "catalog", packageId: "dev.test.bills" };
const bills = (asks: InstallTarget["asks"]): InstallTarget => ({ source, name: "Bills", version: "1.0.0", asks });
const net = [{ id: "net.fetch", reason: "Read rates" }] as unknown as InstallTarget["asks"];
const show = (target: InstallTarget, t: ContextsTree) => act(async () => { render(h(InstallFlow, { target, tree: t, onDone: () => {}, onClose, toast: () => {} }), root); await Promise.resolve(); });
const text = () => document.body.textContent ?? "";
const press = (name: string) => act(async () => {
  const b = [...document.body.querySelectorAll("button")].find((x) => x.textContent === name);
  if (!b) throw new Error(`no ${name}`);
  b.click(); await Promise.resolve();
});
const review = { status: "review", review: { reviewId: "r1", app: { id: "dev.test.bills", name: "Bills", version: "1.0.0", publisher: "Test" }, scope: { kind: "user" }, capabilities: net } } as unknown as Awaited<ReturnType<typeof api.install>>;

it("goes straight to what the app asks for", async () => {
  const install = vi.spyOn(api, "install").mockResolvedValue(review);
  await show(bills(net), tree("Personal"));
  await vi.waitFor(() => expect(text()).toContain("Nothing changes until you press Install."));
  expect(install).toHaveBeenCalledExactlyOnceWith(source, { kind: "user" }, false);
  expect(text()).not.toContain("Who is this for?");
  expect(text()).not.toContain("just me");
});

it("still waits for a press when the app asks for nothing, or the listing does not say", async () => {
  const install = vi.spyOn(api, "install").mockReturnValue(new Promise(() => {}));
  for (const asks of [[], undefined]) {
    await show(bills(asks), tree("Personal"));
    expect(text()).toContain("Install Bills?");
    expect(text()).not.toContain("Who is this for?");
    expect(install).not.toHaveBeenCalled();
    await press("Cancel");
    expect(onClose).toHaveBeenCalledOnce();
    onClose.mockReset();
    act(() => render(null, root));
  }
  await show(bills([]), tree("Personal"));
  await press("Install");
  expect(install).toHaveBeenCalledExactlyOnceWith(source, { kind: "user" }, false);
});

it("asks who it is for when there is more than one answer", async () => {
  const install = vi.spyOn(api, "install");
  await show(bills(net), tree("Home", "Studio"));
  expect(text()).toContain("Who is this for?");
  expect(text()).toContain("This workspace");
  await press("Continue");
  expect(text()).toContain("Back");
  expect(install).not.toHaveBeenCalled();
});

it("goes from who it is for to the review of a teammate's app that has one whatever it asks for, with no step that says it installs", async () => {
  const install = vi.spyOn(api, "install").mockResolvedValue(review);
  await show({ ...bills([]), reviewed: true }, tree("Home", "Studio"));
  await press("Continue");
  await vi.waitFor(() => expect(text()).toContain("Review install"));
  expect(install).toHaveBeenCalledExactlyOnceWith(source, { kind: "user" }, false);
  expect(text()).not.toContain("installs when you press Install");
});
