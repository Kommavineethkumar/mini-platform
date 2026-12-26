// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { CHANGES_MAX, changesIn, launcherChanges, takesBack } from "./launcherUndo";
import { protection } from "./lock";
import { apps, contexts, toasts } from "./store";

const lines = () => launcherChanges.value.map((c) => c.line);
const settle = () => new Promise((r) => setTimeout(r, 0));
const app = (id: string) => ({ id, enabled: true, version: "1", manifest: { name: id } });
const goTo = (workspace: string) => { contexts.value = { local: [], accounts: [], active: { workspace } } as never; };
afterEach(() => { launcherChanges.value = []; toasts.value = []; protection.value = null; apps.value = []; contexts.value = null as never; });

describe("what the launcher changed", () => {
  it("keeps the newest ten, newest first", () => {
    for (let i = 1; i <= CHANGES_MAX + 2; i++) takesBack(`Change ${i}.`, () => {});
    expect(lines()).toHaveLength(CHANGES_MAX);
    expect(lines()[0]).toBe("Change 12");
    expect(lines().at(-1)).toBe("Change 3");
  });
  it("takes one back once, from its notice or from the list, and says so", async () => {
    let ran = 0;
    const press = takesBack("Hid “Notes” from the command bar.", () => { ran++; }, { done: "“Notes” is in the command bar again." });
    await launcherChanges.value[0]?.back?.();
    expect(lines()).toEqual([]);
    expect(toasts.value.at(-1)?.text).toBe("“Notes” is in the command bar again.");
    press(); await settle();
    expect(ran).toBe(1);
    expect(toasts.value.at(-1)?.text).toBe("That was taken back already.");
  });
  it("keeps one that could not be taken back, and does not say it was", async () => {
    let ok = false;
    const press = takesBack("Closed “Mail”.", () => ok, { done: "Back." });
    press(); await settle();
    expect(lines()).toEqual(["Closed “Mail”"]);
    expect(toasts.value).toEqual([]);
    ok = true; press(); await settle();
    expect(lines()).toEqual([]);
  });
  it("forgets them all when Mini locks and when another workspace comes to the front", () => {
    goTo("a"); takesBack("One", () => {});
    goTo("b"); expect(lines()).toEqual([]);
    takesBack("Two", () => {});
    protection.value = { state: "locked" } as never;
    expect(lines()).toEqual([]);
  });
  it("lists one that was done in the workspace the person has left since under that workspace, not under this one", () => {
    goTo("a"); goTo("b"); // the app answered only now
    takesBack("Renamed “plan”", () => {}, { workspace: "a" });
    expect(changesIn(launcherChanges.value, "b", () => true)).toEqual([]);
  });
  it("forgets those of an app that is no longer here", () => {
    apps.value = [app("files"), app("bills")] as never;
    takesBack("Moved", () => {}, { appId: "files" }); takesBack("Paid", () => {}, { appId: "bills" }); takesBack("Dark mode on", () => {});
    expect(changesIn(launcherChanges.value, launcherChanges.value[0]?.workspace ?? "", (id) => id !== "bills").map((c) => c.line)).toEqual(["Dark mode on", "Moved"]);
    apps.value = [app("files")] as never;
    expect(lines()).toEqual(["Dark mode on", "Moved"]);
  });
});
