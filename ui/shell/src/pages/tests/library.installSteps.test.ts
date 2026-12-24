// The Library store flow's pure steps (LIB-03, LIB-07): the words of the dialog before an install, what an install added, the Updates
// list's rows, and what Update all does and says.
import { describe, expect, it } from "vitest";
import { addedLines, askedOf, confirmCopy, forWhom, needsConsent, updateAllNote, updateAllPlan, updateAllSummary, updateRow, versionMove } from "../library/installSteps";

describe("the one dialog before an install (LIB-03)", () => {
  it("installs at once when it asks for nothing to allow", () => {
    expect(confirmCopy([{ id: "storage.kv" }, { id: "notify" }])).toEqual({ next: "It asks for nothing outside itself.", button: "Install" });
  });
  it("names who it is for the way a sentence needs it", () => {
    expect(forWhom("Just me")).toBe("just you");
    expect(forWhom("Atlas")).toBe("Atlas");
  });
  it("says a review follows when it asks for something to allow, and only continues", () => {
    const c = confirmCopy([{ id: "host.pty" }]);
    expect(c.button).toBe("Continue");
    expect(c.next).toContain("Nothing installs until you accept.");
  });
  it("does not claim either when the catalogue does not say what it asks for", () => {
    const c = confirmCopy();
    expect(c.button).toBe("Install");
    expect(c.next).toBe("If it asks for anything, you choose what to allow first.");
    expect(needsConsent(undefined)).toBeUndefined();
    expect(needsConsent([])).toBe(false);
  });
  it("reads what a listing asks for from the catalogue, else from the manifest the host carries", () => {
    expect(askedOf({ capabilities: [{ id: "notify" } as never] })?.map((c) => c.id)).toEqual(["notify"]);
    expect(askedOf({ manifest: { capabilities: [{ id: "net.fetch" }, null, { nope: 1 }] } })?.map((c) => c.id)).toEqual(["net.fetch"]);
    expect(askedOf({})).toBeUndefined();
  });
});

describe("what an install added", () => {
  it("lists screens, actions, a worker, settings and widgets from the installed manifest", () => {
    const lines = addedLines({ views: [{ id: "main", title: "Terminal", slots: ["main"] }] as never, actions: [{ id: "run" }] as never, widgets: [{ id: "a", title: "A" }, { id: "b", title: "B" }] as never });
    expect(lines).toEqual(["1 screen: Terminal", "1 thing it can do when you or an agent ask", "2 widgets for the Dashboard"]);
  });
  it("says nothing for a manifest it does not have", () => {
    expect(addedLines(undefined)).toEqual([]);
    expect(addedLines({ name: "Bare" })).toEqual([]);
  });
});

describe("the Updates list (LIB-07)", () => {
  const e = (name: string, o: Record<string, unknown> = {}) => ({ name, packageId: `dev.t.${name}`, version: "1.0.0", installedVersion: "0.9.2", whatsNew: null, ...o }) as never;

  it("shows the move from the installed version, what it adds, and the notes", () => {
    const r = updateRow(e("Terminal", { permissionsAdded: [{ id: "vault", label: "Vault", change: "new" }, { id: "host.fs", change: "wider" }], whatsNew: "  Tabs.  " }));
    expect(versionMove(r)).toBe("0.9.2 → 1.0.0");
    expect(r.added).toEqual(["Vault", "host.fs (wider)"]);
    expect(r).toMatchObject({ same: false, review: true, notes: "Tabs." });
  });
  it("says No new access only when the catalogue says it adds nothing", () => {
    expect(updateRow(e("Focus", { permissionsAdded: [] })).same).toBe(true);
    expect(updateRow(e("Focus")).same).toBe(false);
    expect(versionMove(updateRow(e("Focus", { installedVersion: null })))).toBe("New version 1.0.0");
  });
  it("Update all takes the updates that add nothing and leaves the others for their review", () => {
    const plan = updateAllPlan([e("A", { permissionsAdded: [] }), e("B", { permissionsAdded: [{ id: "x", change: "new" }] }), e("C")]);
    expect(plan.now.map((x: { name: string }) => x.name)).toEqual(["A", "C"]);
    expect(plan.review.map((x: { name: string }) => x.name)).toEqual(["B"]);
    expect(updateAllNote(plan)).toBe("B asks for more access, so it waits for your review. Update all updates the rest.");
    expect(updateAllNote({ now: [], review: [{ name: "B" }, { name: "D" }] })).toBe("B and D ask for more access. Press Review on each row to see what it adds.");
    expect(updateAllNote({ now: [{ name: "A" }], review: [] })).toBeUndefined();
  });
  it("says what updated, and makes a failure a failure", () => {
    expect(updateAllSummary({ updated: ["A", "C"], failed: [] })).toEqual({ text: "Updated A and C.", error: false });
    expect(updateAllSummary({ updated: ["A"], failed: ["C"] })).toEqual({ text: "Couldn’t update C. Updated A.", error: true });
    expect(updateAllSummary({ updated: [], failed: [], stoppedForReview: "C" }).text).toBe("C asks for more access: its review is open.");
    expect(updateAllSummary({ updated: ["A", "B", "C", "D"], failed: [] }).text).toBe("Updated A, B and 2 more.");
  });
});
