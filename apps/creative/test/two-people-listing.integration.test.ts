// A session that two people open at the same time, one of them without a connection, over their own Minis and one Portal
// (tools/e2e/two-people.ts): it is listed once, as whoever was first listed it, and nobody is told that a change of theirs was lost.
import { expect, it } from "vitest";
import { team, until } from "../../../tools/e2e/two-people";
import { listSession } from "../src/listing";
import { SESSIONS_ROOM, validSession, type SessionInfo } from "../src/model";

it.skipIf(!process.env.MINI_E2E_BINARY)("lists a session opened offline without a word when somebody else listed it meanwhile, and lists one nobody else did", async () => {
  const t = await team({ people: ["Asha", "Ben"], apps: ["dev.mini.creative"], project: "Launch" });
  try {
    const [a, b] = await Promise.all(["Asha", "Ben"].map(async (n) => (await t.of(n).mini("dev.mini.creative")).collab.room<SessionInfo, unknown>(SESSIONS_ROOM, { validate: validSession })));
    if (!a || !b) throw new Error("Someone is missing");
    const info = (room: typeof a, more: object = {}): SessionInfo => ({ title: "Design review", kind: "review", by: room.scope.self ?? { id: "", name: "" }, at: Date.now(), ...more });
    const told: string[] = [];
    b.subscribe("refused", ({ message }) => { told.push(message); });
    b.subscribe("conflict", ({ id }) => { told.push(id); });
    const planned = info(a, { starts: 1000, ends: 2000 });
    await listSession(a, "planned", planned);
    await until("the planned one for Ben", () => b.get("planned"));

    await t.of("Ben").offline();
    await listSession(b, "both", info(b));
    await listSession(b, "mine", info(b, { title: "Only Ben" }));
    // Schedule moved it, says Ben's; Asha gives it another name.
    await listSession(b, "planned", { ...planned, starts: 3000, ends: 4000 }, planned);
    await listSession(a, "both", info(a));
    await a.update("planned", { ...planned, title: "Design review, spring" }, { base: planned });
    await t.of("Ben").online();
    await until("all three for both", () => [a, b].every((r) => r.get("mine")?.value.title === "Only Ben" && r.get("both")?.value.by.name === "Asha" && !r.get("both")?.pending), 30_000);
    await until("the new times under the new name", () => [a, b].every((r) => r.get("planned")?.value.starts === 3000 && r.get("planned")?.value.title === "Design review, spring"), 30_000);
    expect(b.entries().filter((e) => e.pending)).toEqual([]);
    // Mini waits this long before it says that a change was refused.
    await new Promise((r) => setTimeout(r, 2000));
    expect(told).toEqual([]);
  } finally { await t.end(); }
}, 120_000);
