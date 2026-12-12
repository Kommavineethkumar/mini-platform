// A stream per Room: the record of which Room a note was written in, the "This room" view, and the Customs wall on what
// companions' words may reach (shared entries and this Room's, never another Room's).
import { describe, expect, it } from "vitest";
import { addNoteRoom, companionReach, inRoomView, madeIn, MAX_NOTE_ROOMS, readNoteRooms, roomsByNote, walledFrom } from "../src/core/stream/rooms";

const A = { id: "rm_aaaa1111", name: "Client Atlas" };
const B = { id: "rm_bbbb2222", name: "Client Birch" };

describe("which Room a note was written in", () => {
  it("is read safely: malformed records are dropped, one per note, the latest kept", () => {
    expect(readNoteRooms("x")).toEqual([]);
    expect(readNoteRooms([
      { noteId: "n_1", room: A.id, roomName: A.name, at: 1 },
      { noteId: "n_1", room: B.id, at: 5 },
      { noteId: "bad id", room: A.id, at: 2 },
      { noteId: "n_2", room: "no spaces allowed", at: 2 },
      null,
      { noteId: "n_3", room: A.id, roomName: "  Client\nAtlas  ", at: 3 },
    ])).toEqual([
      { noteId: "n_3", room: A.id, roomName: "Client Atlas", at: 3 },
      { noteId: "n_1", room: B.id, at: 5 },
    ]);
  });

  it("adds one note at a time and keeps within its limit, the oldest going first", () => {
    let list = addNoteRoom([], "n_1", A, 1);
    list = addNoteRoom(list, "n_1", B, 2);
    expect(list).toEqual([{ noteId: "n_1", room: B.id, roomName: B.name, at: 2 }]);
    expect(addNoteRoom(list, "n_2", { id: "not a room" }, 3)).toEqual(list);
    const many = Array.from({ length: MAX_NOTE_ROOMS + 2 }, (_, i) => i).reduce((l, i) => addNoteRoom(l, `n_${i}`, A, i), [] as ReturnType<typeof addNoteRoom>);
    expect(many).toHaveLength(MAX_NOTE_ROOMS);
    expect(many[0]?.noteId).toBe("n_2");
  });
});

describe("in a Room", () => {
  const rooms = roomsByNote([{ noteId: "n_a", room: A.id, at: 1 }, { noteId: "n_b", room: B.id, roomName: B.name, at: 2 }]);
  const entries = [{ id: "n_a" }, { id: "n_b" }, { id: "n_shared" }];
  const map = new Map(entries.map((e) => [e.id, e]));

  it("This room shows only what was written in it; All rooms, and no Room, show everything", () => {
    expect(inRoomView(entries, rooms, A.id, true).map((e) => e.id)).toEqual(["n_a"]);
    expect(inRoomView(entries, rooms, A.id, false).map((e) => e.id)).toEqual(["n_a", "n_b", "n_shared"]);
    expect(inRoomView(entries, rooms, undefined, true).map((e) => e.id)).toEqual(["n_a", "n_b", "n_shared"]);
    expect(madeIn("n_shared", rooms, A.id)).toBe(false);
  });

  it("walls what another Room wrote from companions here, as Customs walls a run's memory", () => {
    expect(walledFrom("n_b", rooms, A.id)).toBe(true);
    expect(walledFrom("n_a", rooms, A.id)).toBe(false);
    expect(walledFrom("n_shared", rooms, A.id)).toBe(false);
    expect([...companionReach(map, rooms, A.id).keys()]).toEqual(["n_a", "n_shared"]);
    expect([...companionReach(map, rooms, B.id).keys()]).toEqual(["n_b", "n_shared"]);
    // no Room (the lab off): nothing walled, and the same map comes back
    expect(companionReach(map, rooms, undefined)).toBe(map);
    expect(walledFrom("n_b", rooms, undefined)).toBe(false);
  });
});
