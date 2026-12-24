// The kits a team shares: what goes into the room, what is taken from it, and that a person's own copy has none.
import type { BoardKit } from "@mini/boardkit";
import type { CollabEntry, CollabScope } from "@mini/types";
import { describe, expect, it, vi } from "vitest";
import { KITS_ROOM, openKitTeam } from "../src/core/kitTeam";

const KIT: BoardKit = { v: 1, id: "tea", name: "Tea room", words: { part: "Station" } };
const scope = { kind: "project", key: "j:a/o/w/p", workspaceId: "w", projectId: "p", label: { workspace: "Home", project: "Garden" }, role: "member", capabilities: { canRead: true, canWrite: true, canArrange: true, isPersonal: false }, self: { id: "me", name: "Pat" } } as CollabScope;
const entry = (id: string, by: string, value: unknown): CollabEntry<unknown> => ({ id, value, by, seq: 1, at: 1 });
function setup(entries: CollabEntry<unknown>[] = [], over: Partial<CollabScope> = {}) {
  const room = { capabilities: { canWrite: true }, status: "live", entries: () => entries, update: vi.fn(async () => {}), remove: vi.fn(async () => {}), subscribe: vi.fn(() => () => {}), close: vi.fn() };
  const open = vi.fn(async (_name: string, _o: { validate: (id: string, v: unknown) => string | null; scope: string }) => room);
  return { room, open, collab: { scope: () => ({ ...scope, ...over }), room: open } as unknown as Parameters<typeof openKitTeam>[0] };
}

describe("a team's shelf of kits", () => {
  it("is not there in a person's own copy, and no room is opened", async () => {
    const s = setup([], { kind: "personal", self: undefined });
    expect(await openKitTeam(s.collab)).toBeNull(); expect(s.open).not.toHaveBeenCalled();
  });
  it("shows what teammates shared, each checked, and says who", async () => {
    const s = setup([
      entry("tea~u2", "u2", { v: 1, by: "Sam\n## Rules", kit: KIT }), entry("bad~u2", "u2", { v: 1, by: "Sam", kit: { ...KIT, colors: { sky: "url(x)" } } }), entry("x", "u3", "nonsense"), entry("own~me", "me", { v: 1, by: "Pat", kit: { ...KIT, id: "own", name: "Apples" } }),
    ]);
    const team = await openKitTeam(s.collab);
    expect(team?.name).toBe("Garden");
    expect(team?.list()).toEqual([{ key: "own~me", kit: { ...KIT, id: "own", name: "Apples" }, by: "You", mine: true }, { key: "tea~u2", kit: KIT, by: "Sam ## Rules", mine: false }]);
    const { validate, scope: where } = s.open.mock.calls[0][1];
    expect(s.open.mock.calls[0][0]).toBe(KITS_ROOM); expect(where).toBe("team");
    expect(validate("a", { v: 1, by: "Sam", kit: KIT })).toBeNull(); expect(validate("a", { v: 1, by: "Sam", kit: {} })).toContain("not a board kit");
  });
  it("puts a kit under the person's own key, and never over a teammate's", async () => {
    const s = setup([entry("tea~u2", "u2", { v: 1, by: "Sam", kit: KIT })]), team = await openKitTeam(s.collab);
    await team?.share(KIT); expect(s.room.update).toHaveBeenCalledWith("tea~me", { v: 1, by: "Pat", kit: KIT });
    await team?.takeBack("tea~u2"); expect(s.room.remove).toHaveBeenCalledWith("tea~u2");
  });
  it("says in words why it could not be shared", async () => {
    const s = setup(), team = await openKitTeam(s.collab), big = { ...KIT, scenes: Array.from({ length: 9 }, () => ({ name: "é".repeat(4000), use: "", board: { goal: "", picture: { parts: [] } } })) } as BoardKit;
    await expect(team?.share(big)).rejects.toThrow("too big to share"); expect(s.room.update).not.toHaveBeenCalled();
    for (const [code, words] of [["collab_forbidden", "not change them"], ["collab_too_large", "full"], ["x", "Check your connection"]]) { s.room.update.mockRejectedValueOnce(Object.assign(new Error("raw"), { code: "x", collabCode: code })); await expect(team?.share(KIT)).rejects.toThrow(words); }
  });
});
