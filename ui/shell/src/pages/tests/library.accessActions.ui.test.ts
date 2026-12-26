// @vitest-environment happy-dom
// The access table on an app's page: which actions of other apps it may use, by app and in words, all of them, with the exact ids
// only as tips.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { AppSettings } from "../library/AppSettings";
import { resetActionNamesForTest } from "../../state/actionNames";
import { resetLabsForTest } from "../../state/labs";

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root); resetLabsForTest();
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 }));
  vi.spyOn(api, "activity").mockResolvedValue([]);
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); resetLabsForTest(); resetActionNamesForTest(); });

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const open = async (actions: string[]) => {
  vi.spyOn(api, "app").mockResolvedValue({
    id: "dev.test.bills", version: "1.0.0", scope: { kind: "user" }, enabled: true, required: false, source: "local", sha256: "x", installedAt: 1, dir: "/x",
    manifest: { id: "dev.test.bills", name: "Bills", version: "1.0.0", publisher: { name: "Lantern" }, views: [], actions: [], settings: [],
      capabilities: [{ id: "actions.invoke", reason: "Write a payment", actions }, { id: "shell.views", reason: "Open Schedule" }] },
    grants: [], settings: {},
  } as never);
  act(() => render(h(AppSettings, { appId: "dev.test.bills", tree: undefined, onBack: () => {}, openApp: () => {}, toast: () => {}, onGone: () => {} }), root));
  await flush(); await flush();
};
const row = (id: string) => root.querySelector(`.lib-cap b[title="${id}"]`)?.closest(".lib-cap");

it("says a few actions in one sentence, by app, with no id in sight", async () => {
  await open(["spending.add.v1", "schedule.event.create.v1"]);
  expect(row("actions.invoke")?.textContent).toBe("Other appsUse only these actions of other apps: Spending (add) and Schedule (event create)");
  expect(row("actions.invoke")?.querySelector(".muted")?.getAttribute("title")).toBe("spending.add.v1, schedule.event.create.v1");
  expect(root.querySelector('[data-testid="each-action"]')).toBeNull();
  // Two accesses, two names.
  expect(row("shell.views")?.querySelector("b")?.textContent).toBe("Open other apps");
});

it("counts many by app, and lists every one of them on a press", async () => {
  const ids = ["add", "list", "edit", "linked", "undo", "setup"].map((x) => `spending.${x}.v1`).concat("files.keep.v1", "*.kept.list.v1");
  await open(ids);
  const cell = row("actions.invoke");
  expect(cell?.querySelector(":scope > .muted")?.textContent).toBe("Use only 8 actions of other apps: Spending (6), Files (1) and any app (1)");
  const fold = cell?.querySelector<HTMLDetailsElement>('[data-testid="each-action"]');
  expect(fold?.open).toBe(false);
  expect(fold?.querySelector("summary")?.textContent).toBe("Show all 8");
  expect([...(fold?.querySelectorAll("dl > div") ?? [])].map((d) => d.textContent)).toEqual(["Spendingadd, list, edit, linked, undo, setup", "Fileskeep", "Any appkept list"]);
  expect([...(fold?.querySelectorAll("dd span") ?? [])].map((x) => x.getAttribute("title"))).toEqual(ids);
  expect(cell?.textContent).not.toMatch(/\.v1/);
});
