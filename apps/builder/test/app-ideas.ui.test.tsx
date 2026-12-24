// @vitest-environment happy-dom
// Start in Builder itself: the ideas come from the actions this Mini lists, reading none of them, and one that is pressed waits in the box.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { APP_IDEAS } from "../src/core/appIdeas";
import { draftOf } from "../src/core/blueprints";
import { Store } from "../src/core/persist";
import { App, type Host } from "../src/ui/App";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); document.getElementById("mini-overlay-root")?.remove(); });

it("offers My day where Schedule and Board are, and builds nothing on the press", async () => {
  const complete = vi.fn(async function* () { yield { type: "done" as const }; });
  const readApp = vi.fn(async () => null);
  const actions = [["schedule.events.list.v1", "Schedule"], ["teamboard.tasks.list.v1", "Board"]].map(([id = "", appName = ""]) => ({ id, title: id, appName, sideEffect: "none", handler: "worker" }));
  const host: Host = {
    store: new Store(null), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {},
    model: { complete, catalog: async () => ({ access: "ready" as const, model: "Qwen" }) }, actionsPromise: Promise.resolve(actions), readApp, settings: () => ({}),
  };
  await act(async () => { render(h(App, { initial: draftOf("focus"), host }), root); });
  await vi.waitFor(() => expect(root.querySelector(".bd-start-card-name")?.textContent).toBe("My day"));
  expect(root.querySelectorAll(".bd-start-card")).toHaveLength(6);
  await act(async () => { root.querySelector<HTMLButtonElement>(".bd-start-card")?.click(); });
  expect((root.querySelector(".bd-start-box textarea") as HTMLTextAreaElement).value).toBe(APP_IDEAS.find((i) => i.label === "My day")?.text);
  expect(complete).not.toHaveBeenCalled();
  expect(readApp).not.toHaveBeenCalled();
});
