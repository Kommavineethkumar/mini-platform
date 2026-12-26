// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { toTop } from "../src/core/doc";
import type { Instance } from "../src/core/types";
import { editing } from "../src/ui/ctx";
import "../src/ui/EditWidget";
import { openEdit } from "../src/ui/Grid";
import { button, decl, labHost, mountLab, press, settle } from "./labKit";

const tile = (id: string): Instance => ({ id, ref: { t: "builtin", id }, size: "m" });
const ids = (items: readonly Instance[] = []) => items.map((i) => i.id);
const root = document.createElement("div");
beforeEach(() => { document.body.append(root); });
afterEach(() => { render(null, root); root.remove(); editing.value = null; });

describe("where the top is", () => {
  it("is the first place, or the one after the greeting", () => {
    expect(toTop([tile("clock"), tile("links"), tile("activity")], "activity")).toEqual(["activity", "clock", "links"]);
    expect(toTop([tile("greeting"), tile("clock"), tile("links")], "links")).toEqual(["greeting", "links", "clock"]);
    expect(toTop([tile("clock"), tile("greeting")], "greeting")).toEqual(["greeting", "clock"]);
  });
  it("offers nothing for a widget that is there, or not on the dashboard", () => {
    expect(toTop([tile("greeting"), tile("clock")], "clock")).toBeNull();
    expect(toTop([tile("clock"), tile("links")], "clock")).toBeNull();
    expect(toTop([tile("clock")], "gone")).toBeNull();
    expect(toTop([], "gone")).toBeNull();
  });
});

describe("Move to top", () => {
  it("is one press in a widget's own menu, says so, and can be undone", async () => {
    const host = labHost([decl("dev.mini.teamboard", "due-soon", { title: "Due soon" })], { async sendIntent() { return { ok: true, status: "ok" }; } });
    host.data["dev.mini.teamboard/due-soon"] = { kind: "list", title: "Due soon", items: [{ title: "Send the invoice" }] };
    const due: Instance = { id: "due", ref: { t: "app", app: "dev.mini.teamboard", widget: "due-soon" }, size: "m" };
    const { store } = await mountLab(root, { host, items: [tile("greeting"), tile("clock"), tile("links"), due] });
    await press("More for Due soon");
    await press("Move to top");
    expect(ids(store.doc.value?.items)).toEqual(["greeting", "due", "clock", "links"]);
    expect(store.toastText.value).toBe("Due soon is at the top.");
    await press("Undo");
    expect(ids(store.doc.value?.items)).toEqual(["greeting", "clock", "links", "due"]);
  });

  it("is in Edit widget too, and not for the one that is there", async () => {
    const { store } = await mountLab(root, { host: labHost([]), items: [tile("clock"), tile("links")] });
    await act(async () => { openEdit("clock", { x: 0, y: 0 }); });
    await settle();
    expect(button("Done")).toBeTruthy();
    expect(button("Move to top")).toBeUndefined();
    await act(async () => { openEdit("links", { x: 0, y: 0 }); });
    await settle();
    await press("Move to top");
    expect(ids(store.doc.value?.items)).toEqual(["links", "clock"]);
    expect(editing.value).toBeNull();
  });
});
