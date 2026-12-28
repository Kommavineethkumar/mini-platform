// @vitest-environment happy-dom
// An old link to an app that was moved (docs/design/builder-carry.md, "Moving"): Builder asks where it is, and Mini says so, with one press
// that opens it there. Nobody else can ask, and nothing is said of an app that was not moved.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BUILDER_APP } from "./builderHook";
import { noteMoved } from "./moveWork";
import { apps, contexts, layout, toasts } from "./store";

const garden = { account: "acc", org: "org_1", workspace: "acc/g" };
const tree = (local = [{ id: "local:home", name: "Home" }, { id: "local:side", name: "Side" }], active: object = { workspace: "local:home" }) => ({ local, accounts: [{ id: "acc", user: { id: "me" }, orgs: [{ id: "org_1", name: "Acme", role: "member", workspaces: [{ id: "acc/g", name: "Garden", role: "admin", projects: [] }] }] }], active }) as never;
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  apps.value = [{ id: BUILDER_APP, enabled: true, scope: { kind: "local" }, manifest: { name: "Builder", capabilities: [], views: [{ id: "main", title: "Builder", slots: ["pane"] }] } } as never];
  layout.value = { mode: 1, items: [] }; toasts.value = []; contexts.value = tree(); localStorage.clear();
});
afterEach(() => { document.body.innerHTML = ""; apps.value = []; toasts.value = []; contexts.value = null; localStorage.clear(); vi.unstubAllGlobals(); });
const ask = (project: unknown, appId = BUILDER_APP) => {
  layout.value = { mode: 1, items: [{ id: "it_1", appId, viewId: "main" } as never] };
  const frame = document.createElement("iframe"); frame.dataset.item = "it_1"; document.body.replaceChildren(frame);
  window.dispatchEvent(new MessageEvent("message", { data: { type: "mini.builder.where", project }, source: frame.contentWindow }));
};

it("says where it is now, and opens it there", () => {
  noteMoved({ app: BUILDER_APP, key: "p1", title: "Tally", from: { workspace: "local:home" }, to: garden, toKey: "g1" });
  ask("p1");
  expect(toasts.value.at(-1)).toMatchObject({ text: "“Tally” is in Garden now.", action: "Open it there", private: true });
});
it("opens nothing by itself, and says nothing of another app, to another app, or of a workspace that is not theirs any more", () => {
  noteMoved({ app: BUILDER_APP, key: "p1", title: "Tally", from: { workspace: "local:home" }, to: garden, toKey: "g1" });
  noteMoved({ app: BUILDER_APP, key: "p2", title: "Gone", from: { workspace: "local:home" }, to: { workspace: "local:old" }, toKey: "g2" });
  ask("p9"); ask(3); ask("p1", "com.other.app"); ask("p2");
  contexts.value = tree(undefined, garden); // the link was for the other workspace
  ask("p1");
  expect([toasts.value, layout.value.items.length]).toEqual([[], 1]);
});
