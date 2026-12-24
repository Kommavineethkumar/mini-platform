// @vitest-environment happy-dom
// Lab "What it can touch", round sixty-one: what the newest update added, while Mini is trying it out (portal.html#touch,
// "Updated. On probation for 24 hours, then it stays."; flow LIB-10). An installed app's Library page reads the host's update
// history and probation list: the tiles the update to this version added are marked Added, a note says what it asked for and
// what Mini keeps ready, and an update review's Undo cell says the version before is kept for 24 hours. Everything here only
// shows: nothing is revoked, rolled back or granted.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { Grant } from "@mini/types";
import { api } from "../../api/client";
import { apps } from "../../state";
import { heldLines, tileStatus, touchAreas } from "../common/touchMap";
import { AppSettings } from "../library/AppSettings";
import { recentUpdate, updateNote, withUpdateMarks } from "../library/trialTouch";
import { reviewCells } from "../library/reviewCells";
import { touchLines } from "../library/InstallFlow";
import { reviewLines } from "../library/logic";
import { PROBATION_MS, probation, resetProbationForTest, type ProbationRow } from "../../state/probation";
import { labTouch, resetLabsForTest } from "../../state/labs";
import { labLibRollBack } from "../../state/labSignals";

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root); resetLabsForTest(); resetProbationForTest();
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 }));
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); resetLabsForTest(); resetProbationForTest(); labLibRollBack.value = false; });

const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const HOUR = 3_600_000;
const NOW = 1_800_000_000_000;
const APP = { id: "dev.test.term", version: "1.3.0", scope: { kind: "user" as const } };
const grant = (id: string, capability: string, decision: Grant["decision"] = "allow"): Grant =>
  ({ id, appId: APP.id, capability, constraints: {}, scope: { kind: "user" }, decision, grantedBy: "user", createdAt: 1, expiresAt: 9e15 }) as Grant;
const caps = (...ids: string[]) => ids.map((id) => ({ id }));
const updated = (o: { from?: string; to?: string; at?: number; added?: string[] } = {}) =>
  ({ from: "1.2.0", to: "1.3.0", at: NOW - 5 * HOUR, via: "click", result: "updated", added: ["net.fetch", "host.pty"], ...o });
const onTrial = (o: Partial<ProbationRow> = {}): ProbationRow => ({ appId: APP.id, version: "1.3.0", scope: { kind: "user" }, at: NOW - 5 * HOUR, ...o });

describe("recentUpdate", () => {
  it("reads the update that put this version in, with what it added, once each", () => {
    const u = recentUpdate([updated({ added: ["net.fetch", "net.fetch", "", "host.pty"] }), updated({ from: "1.1.0", to: "1.2.0" })], APP, [], NOW);
    expect(u).toEqual({ from: "1.2.0", to: "1.3.0", at: NOW - 5 * HOUR, added: ["net.fetch", "host.pty"] });
  });

  it("is on probation when the host lists this copy, however old the line", () => {
    const u = recentUpdate([updated({ at: NOW - 30 * HOUR })], APP, [onTrial()], NOW);
    expect(u?.probation).toMatchObject({ version: "1.3.0" });
    expect(recentUpdate([updated()], APP, [onTrial({ version: "1.2.0" })], NOW)?.probation).toBeUndefined();
    expect(recentUpdate([updated()], APP, [onTrial({ scope: { kind: "workspace", id: "w1" } })], NOW)?.probation).toBeUndefined();
  });

  it("leaves out an update older than a day that is not on probation, a roll back and a failed update", () => {
    expect(recentUpdate([updated({ at: NOW - PROBATION_MS - 1 })], APP, [], NOW)).toBeUndefined();
    expect(recentUpdate([updated({ at: undefined })], APP, [], NOW)).toBeUndefined();
    // 1.3.0 failed and Mini went back to 1.2.0: the newest line ending on 1.2.0 is the roll back, not an update.
    const back = [{ from: "1.3.0", to: "1.2.0", at: NOW - HOUR, result: "rolled-back", added: [] }, updated({ from: "1.1.0", to: "1.2.0", at: NOW - 2 * HOUR })];
    expect(recentUpdate(back, { ...APP, version: "1.2.0" }, [], NOW)).toBeUndefined();
    expect(recentUpdate([{ to: "1.3.0", at: NOW - HOUR, result: "failed", added: ["net.fetch"] }], APP, [], NOW)).toBeUndefined();
    expect(recentUpdate(undefined, APP, [], NOW)).toBeUndefined();
  });
});

describe("withUpdateMarks", () => {
  const held = heldLines(caps("host.pty", "net.fetch", "storage.kv") as never, [grant("g1", "host.pty"), grant("g2", "net.fetch")]);

  it("marks only access the app holds, never automatic access, and copies the lines", () => {
    const u = must(recentUpdate([updated({ added: ["net.fetch", "storage.kv", "vault.fill"] })], APP, [], NOW));
    const lines = withUpdateMarks(held, u);
    expect(lines.filter((l) => l.since).map((l) => l.id)).toEqual(["net.fetch"]);
    expect(held.some((l) => l.since)).toBe(false);
    expect(lines.map((l) => l.on)).toEqual(held.map((l) => l.on));
    const tile = must(touchAreas(lines).flatMap((a) => a.tiles).find((t) => t.id === "net.fetch"));
    expect(tile.since).toBe("1.3.0");
    expect(tileStatus(tile, "installed")).toContain("Added by the update to 1.3.0.");
  });

  it("marks nothing without a recent update", () => {
    expect(withUpdateMarks(held, undefined)).toEqual(held);
  });
});

describe("updateNote", () => {
  const held = heldLines(caps("host.pty", "net.fetch") as never, [grant("g1", "host.pty"), grant("g2", "net.fetch")]);

  it("says what the update asked for and, on probation, what Mini keeps ready", () => {
    const u = must(recentUpdate([updated()], APP, [onTrial()], NOW));
    const n = updateNote(u, "Terminal Buddy", held, NOW, false);
    expect(n.lead).toBe("5 hours ago, the update to 1.3.0 asked for more access: Network and Terminal. Terminal Buddy holds all of it, marked Added on the map.");
    expect(n.trial).toBe("Mini is trying 1.3.0 out for 19 more hours and keeps 1.2.0 ready. If 1.3.0 fails to start, Mini puts 1.2.0 back with the access it had then, so network and terminal would go.");
  });

  it("says what is no longer allowed, and names Roll back only when it shows in the Library", () => {
    const some = heldLines(caps("host.pty", "net.fetch") as never, [grant("g1", "host.pty"), grant("g2", "net.fetch", "deny")]);
    const u = must(recentUpdate([updated()], APP, [onTrial()], NOW));
    const n = updateNote(u, "Terminal Buddy", some, NOW, true);
    expect(n.lead).toContain("Terminal Buddy holds terminal, marked Added on the map. Network is not allowed.");
    expect(n.trial).toContain("so terminal would go.");
    expect(n.trial).toContain("Roll back in the Library's Installed list does the same, on your press.");
  });

  it("an update that asked for nothing new, and one no longer on probation", () => {
    const u = must(recentUpdate([updated({ added: [], at: NOW - 30 * 60_000 })], APP, [], NOW));
    expect(updateNote(u, "Terminal Buddy", held, NOW, true)).toEqual({ lead: "Terminal Buddy 1.3.0 came in less than an hour ago. It asked for no new access." });
  });
});

describe("the Library page", () => {
  const app = (grants: Grant[], history: unknown[], version = APP.version) => ({
    ...APP, version, enabled: true, required: false, source: "local", sha256: "x", installedAt: 1, dir: "/x",
    manifest: { id: APP.id, name: "Terminal Buddy", version, publisher: { name: "Lantern" }, views: [], actions: [], capabilities: [{ id: "host.pty" }, { id: "net.fetch" }, { id: "storage.kv" }], settings: [] },
    grants, settings: {}, updateHistory: history,
  });
  const mount = async (history: unknown[], version = APP.version) => {
    const read = vi.spyOn(api, "app").mockResolvedValue(app([grant("g1", "host.pty"), grant("g2", "net.fetch")], history, version) as never);
    vi.spyOn(api, "activity").mockResolvedValue([]);
    act(() => render(h(AppSettings, { appId: APP.id, tree: undefined, onBack: () => {}, openApp: () => {}, toast: () => {}, onGone: () => {} }), root));
    await flush(); await flush();
    return read;
  };

  it("the list that decides how the app updates says what it is for", async () => {
    await mount([]);
    expect(root.querySelector('[data-app-section="updates"] select')?.getAttribute("aria-label")).toBe("How this app updates");
  });

  it("names the Host's restored version in history without claiming it is still installed after a later update", async () => {
    // updates.rs records the attempted version in from and the restored version in to, even for a Portal rollback.
    const rollback = { from: "1.3.0", to: "1.2.0", at: NOW, via: "click", result: "rolled-back", added: [],
      error: "the Portal rolled back the rollout" };
    const previousApps = apps.peek();
    const started = vi.spyOn(api, "started");
    const update = vi.spyOn(api, "updateApp");
    const installedHeading = () => root.querySelector("h1")?.nextElementSibling?.textContent;
    const history = () => root.querySelector('[data-testid="update-history"]')?.textContent;
    const read = await mount([rollback, updated()], "1.2.0");
    try {
      expect(installedHeading()).toContain("1.2.0");
      expect(history()).toContain("Rolled back from 1.3.0 to 1.2.0.");
      expect(history()).not.toMatch(/did not start|is back|the Portal rolled back/);

      read.mockResolvedValue(app([], [updated({ from: "1.2.0", to: "1.4.0", at: NOW + HOUR }), rollback], "1.4.0") as never);
      await act(async () => { apps.value = [...previousApps]; });
      await vi.waitFor(() => expect(installedHeading()).toContain("1.4.0"));
      expect(history()).toContain("1.2.0 to 1.4.0");
      expect(history()).toContain("Rolled back from 1.3.0 to 1.2.0.");
      expect(history()).not.toMatch(/did not start|is back/);
      expect(read).toHaveBeenCalledTimes(2);
      expect(started).not.toHaveBeenCalled();
      expect(update).not.toHaveBeenCalled();
    } finally {
      await act(async () => { render(null, root); apps.value = previousApps; });
    }
  });

  it("shows incomplete rollback history without borrowing the current installed version", async () => {
    await mount([{ from: "1.3.0", result: "rolled-back" }], "1.2.0");
    expect(root.querySelector('[data-testid="update-history"]')?.textContent).toBe("Update historyRollback recorded.");
  });

  it("with the lab off: no note and no marks", async () => {
    probation.value = [onTrial({ at: Date.now() - HOUR })];
    await mount([updated({ at: Date.now() - HOUR })]);
    expect(root.querySelector('[data-testid="touch-update-note"]')).toBeNull();
    expect(root.querySelector("[data-since]")).toBeNull();
  });

  it("with the lab on: the note above the map, the added tiles marked, and nothing to press in the note", async () => {
    labTouch.value = true;
    const revoke = vi.spyOn(api, "revokeGrant");
    probation.value = [onTrial({ at: Date.now() - 2 * HOUR })];
    await mount([updated({ at: Date.now() - 2 * HOUR, added: ["net.fetch"] })]);
    const note = must(root.querySelector<HTMLElement>('[data-testid="touch-update-note"]'), "update note");
    expect(note.getAttribute("role")).toBe("note");
    expect(note.textContent).toContain("2 hours ago, the update to 1.3.0 asked for more access: Network.");
    expect(must(root.querySelector('[data-testid="touch-update-trial"]'), "trial line").textContent).toContain("keeps 1.2.0 ready");
    expect(note.querySelectorAll("button, a, input").length).toBe(0);
    expect(note.compareDocumentPosition(must(root.querySelector('[data-testid="capability-map"]'), "map")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const tile = must(root.querySelector<HTMLElement>('.cmap-tile[data-cap="net.fetch"]'), "Network tile");
    expect(tile.getAttribute("data-since")).toBe("1.3.0");
    expect(tile.querySelector(".cmap-tag")?.textContent).toBe("Added");
    expect(tile.textContent).toContain("Added by the update to 1.3.0.");
    expect(root.querySelector('.cmap-tile[data-cap="host.pty"]')?.getAttribute("data-since")).toBeNull();
    expect(root.querySelector(".cmap-legend")?.textContent).toContain("Added in 1.3.0");
    expect(revoke).not.toHaveBeenCalled();
  });

  it("an old update draws the map plainly", async () => {
    labTouch.value = true;
    await mount([updated({ at: Date.now() - 3 * 24 * HOUR })]);
    expect(root.querySelector('[data-testid="touch-update-note"]')).toBeNull();
    expect(root.querySelector("[data-since]")).toBeNull();
  });
});

describe("an update review's Undo cell", () => {
  const lines = touchLines(reviewLines({
    reviewId: "r", app: { id: APP.id, name: "Terminal Buddy", version: "1.3.0", publisher: "Lantern" }, scope: { kind: "user" },
    capabilities: [{ id: "net.fetch", autoGranted: false }], update: { from: "1.2.0", added: [{ id: "net.fetch", change: "new" }] },
  }));
  const cells = (updating: { from?: string; keptReady?: boolean; rollBack?: boolean }) =>
    reviewCells({ lines, name: "Terminal Buddy", version: "1.3.0", where: "Just me", scopeKind: "user", updating });

  it("says the version before is kept for 24 hours when the host keeps it", () => {
    expect(cells({ from: "1.2.0", keptReady: true }).undo).toEqual({
      state: "partly", text: "Keeps 1.2.0 for 24 hours",
      sub: "If 1.3.0 fails to start, Mini goes back to 1.2.0 with the access it had then. Revoke the new access any time on its Library page",
    });
    expect(cells({ from: "1.2.0", keptReady: true, rollBack: true }).undo.sub).toContain("with the access it had then, or when you press Roll back in the Library.");
    expect(cells({ keptReady: true }).undo.text).toBe("Keeps the version before for 24 hours");
  });

  it("claims nothing kept for a linked dev folder", () => {
    expect(cells({ from: "1.2.0" }).undo).toMatchObject({ state: "partly", text: "Can't go back to 1.2.0" });
  });
});
