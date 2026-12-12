// Living seams, round sixty-two: an app's own `mini.intents.send` names where in the app the send was made, as a copy does,
// read from `mini.seam.place` at the send: ids only, so the seam's ledger can lead back there on the person's press.
import { describe, expect, it } from "vitest";
import { makeIntents } from "../src/intents";
import { readyMini, tick } from "./harness";

const sent: Record<string, unknown>[] = [];
const request = async (_type: string, payload: Record<string, unknown>) => { sent.push(payload); return { ok: true, handler: "h" }; };

describe("makeIntents with a placer", () => {
  it("adds the place read at each send, and nothing that could carry words, an address or a path", async () => {
    sent.length = 0;
    let where: () => unknown = () => ({ noteId: "n_1" });
    const intents = makeIntents(request, () => undefined, () => where() as never);
    await intents.send({ intent: "share.text", data: { text: "a" } });
    where = () => ({ q: "meeting notes" });
    await intents.send({ intent: "share.text", data: { text: "b" } });
    where = () => ({ url: "https://fixture.invalid/x" });
    await intents.send({ intent: "share.text", data: { text: "c" } });
    where = () => { throw new Error("no place"); };
    await intents.send({ intent: "share.text", data: { text: "d" } });
    where = () => undefined;
    await intents.send({ intent: "share.text", data: { text: "e" } });
    expect(sent).toEqual([
      { intent: "share.text", data: { text: "a" }, place: { noteId: "n_1" } },
      { intent: "share.text", data: { text: "b" } },
      { intent: "share.text", data: { text: "c" } },
      { intent: "share.text", data: { text: "d" } },
      { intent: "share.text", data: { text: "e" } },
    ]);
  });

  it("adds none without a placer", async () => {
    sent.length = 0;
    await makeIntents(request, () => undefined).send({ intent: "share.text", data: { text: "a" } });
    expect(sent).toEqual([{ intent: "share.text", data: { text: "a" } }]);
  });
});

describe("through a ready mini", () => {
  it("a send carries the place the app named with mini.seam.place, and none once it stops", async () => {
    const { mini, shell } = await readyMini();
    const stop = mini.seam.place(() => ({ tabId: "t_2" }));
    void mini.intents.send({ intent: "share.url", data: { url: "https://fixture.invalid/a" } });
    await tick(10);
    stop();
    void mini.intents.send({ intent: "share.url", data: { url: "https://fixture.invalid/b" } });
    await tick(10);
    const sends = shell.fromApp.filter((m) => m?.type === "intent.send");
    expect(sends[0]).toMatchObject({ intent: "share.url", place: { tabId: "t_2" } });
    expect(sends[1]?.place).toBeUndefined();
    shell.close();
  });
});
