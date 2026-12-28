// The Library store flow's pure steps (LIB-03, LIB-07): the Confirm step's words, what an install added, the Updates
// list's rows, and what Update all does and says.
import { describe, expect, it } from "vitest";
import { noteCatalog, resetActionNamesForTest } from "../../state/actionNames";
import { addedLines, askedOf, confirmCopy, needsConsent, reviewComes, updateAllNote, updateAllPlan, updateAllSummary, updateRow, versionMove } from "../library/installSteps";

describe("the Confirm step (LIB-03)", () => {
  it("names the app, version and scope, and installs at once when it asks for nothing to allow", () => {
    const c = confirmCopy({ name: "Terminal Buddy", version: "0.9.2", where: "Just me", asks: [{ id: "storage.kv" }, { id: "notify" }] });
    expect(c.line).toBe("Install Terminal Buddy 0.9.2 for just me.");
    expect(c.button).toBe("Install for just me");
  });
  it("says a review follows when it asks for something to allow, and only continues", () => {
    const c = confirmCopy({ name: "Terminal Buddy", version: "0.9.2", where: "Just me", asks: [{ id: "host.pty" }] });
    expect(c.button).toBe("Continue");
    expect(c.next).toContain("Nothing installs until you accept.");
  });
  it("does not claim either when the catalogue does not say what it asks for", () => {
    const c = confirmCopy({ name: "Notes", version: "1.0.0", where: "Atlas" });
    expect(c.button).toBe("Install for Atlas");
    expect(c.next).toContain("If it asks for any permission");
    expect(needsConsent(undefined)).toBeUndefined();
    expect(needsConsent([])).toBe(false);
  });
  it("reads what a listing asks for from the catalogue, else from the manifest the host carries", () => {
    expect(askedOf({ capabilities: [{ id: "notify" } as never] })?.map((c) => c.id)).toEqual(["notify"]);
    expect(askedOf({ manifest: { capabilities: [{ id: "net.fetch" }, null, { nope: 1 }] } })?.map((c) => c.id)).toEqual(["net.fetch"]);
    expect(askedOf({})).toBeUndefined();
  });
  it("knows when the host shows its review although nothing needs a yes: background work or top bar alerts", () => {
    expect(reviewComes({ manifest: { background: { triggers: [] } } })).toBe(true);
    expect(reviewComes({ manifest: { topbar: { activities: [{ id: "due" }] } } })).toBe(true);
    expect([{}, { manifest: null }, { manifest: { topbar: {} } }].map(reviewComes)).toEqual([false, false, false]);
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
    expect(r.added).toEqual(["Vault", "Files (wider)"]); // an older host sends no label: the tile's name, never the id
    expect(r).toMatchObject({ same: false, review: true, notes: "Tabs." });
  });
  it("names whose actions an update uses, not their ids, and leaves the list of them to the review", () => {
    resetActionNamesForTest();
    const actions = ["spending.add.v1", "sharedcosts.settle.v1", "*.kept.list.v1"];
    const bills = e("Bills", {
      manifest: { capabilities: [{ id: "storage.kv" }, { id: "actions.invoke", actions }] },
      permissionsAdded: [{ id: "schedule", label: "Run its own actions on a schedule while Mini is open", change: "new" }, { id: "actions.invoke", label: `Can use only these actions of other apps: ${actions.join(", ")}`, change: "new" }],
    });
    expect(updateRow(bills).added).toEqual(["Run its own actions on a schedule while Mini is open", "Use some actions of Spending, Sharedcosts and other apps"]);
    noteCatalog([{ name: "Shared costs", manifest: { name: "Shared costs", actions: [{ id: "sharedcosts.settle.v1", title: "Settle up" }] } }]);
    expect(updateRow(bills).added[1]).toBe("Use some actions of Spending, Shared costs and other apps");
    resetActionNamesForTest();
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
