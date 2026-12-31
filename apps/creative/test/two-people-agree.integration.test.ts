// Agree together, with a real Portal between two people (tools/e2e/two-people.ts): an agreement that Ben gave while offline, and that
// arrives after Asha took the card off the table, is not his agreement when she puts the card there again with other words.
import { expect, it } from "vitest";
import { team, until } from "../../../tools/e2e/two-people";
import { agreeId, agreementOf, CALL_ID } from "../src/agree";
import { validItem, type Item } from "../src/model";
import type { Room } from "../src/rooms";

it.skipIf(!process.env.MINI_E2E_BINARY)("an agreement counts for the time the card was on the table, not for the next one", async () => {
  const t = await team({ people: ["Asha", "Ben"], apps: ["dev.mini.creative"], project: "Launch" });
  try {
    const [a, b] = await Promise.all(["Asha", "Ben"].map(async (n) => (await (await t.of(n).mini("dev.mini.creative")).collab.room("s.pay", { validate: validItem })) as unknown as Room<Item>));
    if (!a || !b) throw new Error("Someone is missing");
    const asha = a.scope.self ?? { id: "", name: "" }, ben = b.scope.self ?? { id: "", name: "" };
    const agreed = (r: Room<Item>) => agreementOf(r.entries()).agreed.map((p) => p.name);
    const call = () => a.update(CALL_ID, { t: "call", card: "c", by: asha, at: Date.now() });
    const agree = () => b.update(agreeId("c", ben.id), { t: "agree", card: "c", by: ben, at: Date.now() });
    await a.update("c", { t: "card", text: "Meet on Mondays", lane: "ideas", by: asha, at: Date.now() });
    await call();
    await until("Ben to have the card on the table", () => b.get(CALL_ID) !== undefined);
    await t.of("Ben").offline();
    await agree();
    expect(agreed(b)).toEqual(["Ben"]);
    await a.batch([{ op: "del", id: CALL_ID }]);
    await t.of("Ben").online();
    await until("Ben's agreement at the Portal", () => a.get(agreeId("c", ben.id)) !== undefined);
    await a.patch("c", { text: "Meet every day" }, a.get("c")!.value);
    await call();
    expect(agreed(a)).toEqual([]);
    await until("the same at Ben's", () => b.get(CALL_ID) !== undefined && agreed(b).length === 0);
    await agree();
    await until("his agreement to count again", () => agreed(a).length === 1 && agreed(b).length === 1);
  } finally { await t.end(); }
}, 120_000);
