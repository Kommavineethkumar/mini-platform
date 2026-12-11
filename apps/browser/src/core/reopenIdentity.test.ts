// Kin (labs.kin; hub sidebar.html#kin, trade-off "Old tabs have no history to pull"): what Shift+Cmd+T keeps of a closed tab's
// own identity. Pure.
import { describe, expect, it } from "vitest";
import { reopenIdentity, type ClosedTab } from "./closed";

const rec = (over: Partial<ClosedTab> = {}): ClosedTab => ({ url: "https://ring.example/", title: "Ring buffers", closedAt: 1, tabId: "t_ring", parentId: "t_p", openedBy: { appId: "dev.mini.terminal", id: "s_1" }, ...over });
const none = () => false;

describe("Shift+Cmd+T and the tab's own id", () => {
  it("with Kin on, keeps the id, the opener and the row in another app it was opened from", () => {
    expect(reopenIdentity(rec(), true, none)).toEqual({ id: "t_ring", parentId: "t_p", openedBy: { appId: "dev.mini.terminal", id: "s_1" } });
  });

  it("with Kin off, a new id and no opener, as before", () => {
    expect(reopenIdentity(rec(), false, none)).toEqual({ id: null });
  });

  it("a new id while a tab with that id is open, or for a record that kept no id", () => {
    expect(reopenIdentity(rec(), true, (id) => id === "t_ring")).toEqual({ id: null });
    expect(reopenIdentity(rec({ tabId: undefined }), true, none)).toEqual({ id: null });
    expect(reopenIdentity(rec({ tabId: "<odd id>" }), true, none)).toEqual({ id: null });
  });

  it("drops an opener that is itself or not an id, and an odd row", () => {
    expect(reopenIdentity(rec({ parentId: "t_ring", openedBy: undefined }), true, none)).toEqual({ id: "t_ring" });
    expect(reopenIdentity(rec({ parentId: "a b", openedBy: { appId: "", id: "x" } }), true, none)).toEqual({ id: "t_ring" });
  });
});
