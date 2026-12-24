import { describe, expect, it } from "vitest";
import { activityBy, type ActivityRow } from "../src/client";
import { ACTIVITY_SHOW, appNameOf, shownActivity } from "../src/core/shownActivity";

const row = (action: string | undefined, o: Partial<ActivityRow> = {}): ActivityRow => ({ id: action ?? "none", at: 1, kind: "action", summary: "x", result: "ok", actorKind: "app", appId: "dev.mini.teamboard", ...(action ? { action } : {}), ...o });
const DEFS = [{ id: "board.list", sideEffect: "none" as const }, { id: "board.add", sideEffect: "external" as const }];

describe("what Recent activity lists", () => {
  it("leaves out what an app looked up for itself, and keeps what was done", () => {
    expect(shownActivity([row("board.list"), row("board.add"), row(undefined), row("gone.app.read"), row("teamboard.personal.work.v1")], DEFS).map((r) => r.id)).toEqual(["board.add", "none", "gone.app.read"]);
  });
  it("keeps a look-up that failed, and one by the person or an agent", () => {
    const rows = [row("board.list", { id: "failed", result: "error" }), row("board.list", { id: "me", actorKind: "user" }), row("board.list", { id: "agent", actorKind: "agent" })];
    expect(shownActivity(rows, DEFS).map((r) => r.id)).toEqual(["failed", "me", "agent"]);
  });
  it("lists no more than the tile holds", () => {
    expect(shownActivity(Array.from({ length: 80 }, (_, i) => row("board.add", { id: String(i) })), DEFS)).toHaveLength(ACTIVITY_SHOW);
  });
  it("names an app as the person knows it", () => {
    const apps = [{ appId: "dev.mini.teamboard", appName: "Board" }];
    expect(activityBy(row("board.add"), (id) => appNameOf(id, apps))).toBe("Board");
    expect(activityBy(row("board.add", { appId: "dev.mini.vault" }))).toBe("Vault");
    expect(activityBy(row("sweep", { actorKind: "system", appId: undefined }))).toBe("Mini");
  });
});
