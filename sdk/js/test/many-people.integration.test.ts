// Six people around one team room, with a real Portal and a real Mini each: writing at once, away and back, coming late, being
// taken out, looking only, and a large room. Skipped without MINI_E2E_BINARY (tools/e2e/two-people.ts says how to run it).
import { expect, it } from "vitest";
import type { CollabRoom } from "../src/index";
import { team, until } from "../../../tools/e2e/two-people";

const APP = "dev.mini.focus";
interface Card { title?: string; body?: string; n?: number }
type Room = CollabRoom<Card, never>;

/** What a room shows, whatever order its fields came in. */
const shown = (r: Room) => JSON.stringify(r.entries().map((e) => [e.id, Object.entries(e.value).sort()]).sort());
const alike = (what: string, rooms: Room[]) => until(what, () => new Set(rooms.map(shown)).size === 1, 30_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("a team room with several people", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }, { name: "Gil", role: "guest" }, { name: "Olga", elsewhere: true }], apps: [APP] });
  try {
    const enter = async (who: string): Promise<Room> => (await t.of(who).mini(APP)).collab.room<Card, never>("cards", { presenceMs: 0 });
    const [asha, ben, vic, gil] = await Promise.all([enter("Asha"), enter("Ben"), enter("Vic"), enter("Gil")]);
    const here = [asha, ben, vic, gil];

    // One card, two fields, two people at once: both stay. The same field: one of them, the same one for everybody.
    await asha.update("card", { title: "Launch", body: "Draft", n: 0 });
    await until("the card", () => here.every((r) => r.get("card")));
    const from = asha.get("card")?.value ?? {};
    await Promise.all([asha.patch("card", { title: "Launch day" }, from), ben.patch("card", { body: "Final" }, from)]);
    await until("both changes", () => here.every((r) => r.get("card")?.value.title === "Launch day" && r.get("card")?.value.body === "Final"));
    await Promise.allSettled(Array.from({ length: 20 }, (_, n) => (n % 2 ? asha : ben).update("hot", { n })));
    await alike("one answer for a card everyone writes", here);

    // Who may only look reads everything and changes nothing, and nor does the Portal take it from somebody else's program.
    for (const [who, room] of [["Vic", vic], ["Gil", gil]] as const) {
      expect(room.readOnly).toBe(true);
      await expect(room.update("card", { title: who })).rejects.toThrow(/view-only/);
    }
    const at = (who: string, app: string, room: string, action = "") =>
      `/collab/workspace/${encodeURIComponent(`${t.of(who).account}/${t.workspace}`)}/${room}${action}?${new URLSearchParams({ account: t.of(who).account, org: t.org, app_id: app })}`;
    const set = { session: "s_probe", ops: [{ op: "set", id: "card", value: { title: "No" } }] };
    // Mini's own rooms too: who is here, the discussions, the team shelf.
    for (const [app, room] of [[APP, "cards"], ["core", "people"], ["core", "items"], ["core", "shelf"]] as const) {
      for (const who of ["Vic", "Gil"]) await expect(t.of(who).call("POST", at(who, app, room, "/ops"), set), `${who} in ${room}`).rejects.toThrow(/ 403 /);
      await expect(t.of("Olga").call("GET", at("Olga", app, room)), `Olga in ${room}`).rejects.toThrow(/ 404 /);
      await expect(t.of("Olga").call("POST", at("Olga", app, room, "/ops"), set), `Olga in ${room}`).rejects.toThrow(/ 404 /);
    }

    // Asha is away: she goes on writing, and so do the others. Back, both are there, and she is told which of hers gave way.
    const gaveWay: string[] = [];
    const told: string[] = [];
    asha.subscribe("conflict", (c) => { gaveWay.push(c.id); });
    asha.subscribe("refused", (r) => { told.push(r.message, ...r.writes.map((w) => (w.value as Card).title ?? "")); });
    await t.of("Asha").offline();
    await asha.update("on the train", { n: 1 });
    await asha.update("card", { title: "Launch week", body: "Final", n: 0 });
    await until("offline", () => asha.status === "offline");
    await ben.update("card", { title: "Launch day", body: "Final", n: 5 });
    await ben.update("meanwhile", { n: 2 });
    await t.of("Asha").online();
    await alike("the same after coming back", here);
    expect(ben.get("on the train")?.value).toEqual({ n: 1 });
    expect(asha.get("meanwhile")?.value).toEqual({ n: 2 });
    expect(asha.get("card")?.value.n).toBe(5);
    expect(gaveWay).toEqual(["card"]);
    expect(told).toEqual(["A change you made offline could not be saved: someone changed it first. It said “Launch week”.", "Launch week"]);

    // Cara joins while the others write, and opens the room again and again: no change falls between reading and listening.
    let writing = true, n = 0;
    const busy = (async () => {
      while (writing) {
        await ben.update(`busy-${n++ % 30}`, { n });
        if (n % 5 === 0) await ben.remove(`busy-${(n * 3) % 30}`).catch(() => {});
      }
    })();
    const cara = await t.join("Cara"), late: Room[] = [];
    try { for (let i = 0; i < 10; i++) late.push(await enter("Cara")); } finally { writing = false; }
    await busy;
    await alike("the same for who came late", [...here, ...late]);

    // Taken out of the workspace: her own Mini lets go of it by itself, and nothing goes in or out any more.
    await t.admin("DELETE", `/workspaces/${t.workspace}/members/${cara.id}`);
    await until("Cara's Mini without the workspace", async () => !JSON.stringify(await cara.call("GET", "/contexts")).includes(t.workspace));
    await ben.update("after she left", { n: 1 });
    await expect(late[0]?.update("card", { title: "Cara" })).rejects.toThrow();
    await expect(cara.call("GET", at("Cara", "core", "items"))).rejects.toThrow(/ 404 /);
    await until("the change with the others", () => here.every((r) => r.get("after she left")));
    for (const r of late) { expect(r.get("after she left")).toBeUndefined(); r.close(); }

    // A thousand cards, some of them long: the same for who was there and for who opens it now.
    for (let b = 0; b < 20; b++) await ben.batch(Array.from({ length: 50 }, (_, i) => ({ op: "set" as const, id: `many-${b * 50 + i}`, value: { n: i, ...(b ? {} : { body: "long ".repeat(500) }) } })));
    await alike("a large room", [...here, await enter("Vic")]);
    expect(vic.entries().length).toBeGreaterThan(1000);
  } finally { await t.end(); }
}, 90_000);
