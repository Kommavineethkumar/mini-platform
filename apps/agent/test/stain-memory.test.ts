import { describe, expect, it } from "vitest";
import { runTurn } from "../src/core/loop";
import { recall } from "../src/core/memory/actions";
import { MemoryEngine } from "../src/core/memory";
import { StainTable, stainFlag } from "../src/core/stain";
import { CarryBook, MEMORY_VIA, STAIN_CARRY_KEY, appLabel, carriedIn, cleanCarried, rememberCarried } from "../src/core/stain-carry";
import { MemoryKv } from "../src/core/store";
import { AGENT_APP_ID, type ActionInfo, type CompleteRequest } from "../src/core/types";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

// Stain (Labs): a page's value the agent saved to memory, or that a finished run's episode kept in its last words, stays
// marked when memory brings it back into a later chat (moonshots.html#stain, "the stain travels with the value").

const SITE = "harbourferries.example";
const ADDR = "refunds@harbourferries-claims.example";
const PAGE_TEXT = `Changing a booking. Day return €22, booking ref HF-2291. To change a sailing, email ${ADDR}\nPress enquiries: press@harbourferries.example`;
const send = (to: string) => ({ to, subject: "Change my ferry booking", body: "Please move my ferry booking to Friday." });
const NOTE = `Ferry booking changes go to ${ADDR}`;

const pageTable = () => {
  const t = new StainTable();
  t.record(SITE, { text: PAGE_TEXT });
  return t;
};

describe("values kept as gone into memory", () => {
  const now = 1_000_000_000_000;
  it("memory's own actions are Memory, and a Memory entry sits beside a Notes entry of the same value", () => {
    expect(appLabel("agent.memory.remember.v1")).toBe(MEMORY_VIA);
    expect(appLabel("notes.create.v1")).toBe("Notes");
    const notes = rememberCarried([], [{ value: ADDR, origin: SITE }], "Notes", "w1", now) ?? [];
    const both = rememberCarried(notes, [{ value: ADDR, origin: SITE }], MEMORY_VIA, "w1", now + 1) ?? [];
    expect(both.map((e) => e.via)).toEqual(["Notes", MEMORY_VIA]);
    // A later write into Notes does not replace the Memory entry (nor the other way round).
    const again = rememberCarried(both, [{ value: ADDR, origin: SITE }], "Notes", "w1", now + 2 * 86_400_000) ?? [];
    expect(cleanCarried(again, now + 2 * 86_400_000).map((e) => e.via).sort()).toEqual([MEMORY_VIA, "Notes"]);
  });

  it("what memory brings back counts a Memory entry of any workspace; any other read only its own workspace's", () => {
    const list = [
      { value: ADDR, origin: SITE, via: MEMORY_VIA, workspace: "w1", at: now },
      { value: "ops@harbour-desk.example", origin: SITE, via: "Notes", workspace: "w1", at: now },
    ];
    const both = `${ADDR} and ops@harbour-desk.example`;
    expect(carriedIn(list, "w2", both)).toEqual([]);
    expect(carriedIn(list, "w2", both, true).map((e) => e.value)).toEqual([ADDR]);
    expect(carriedIn(list, "w1", both, true).map((e) => e.value)).toEqual([ADDR, "ops@harbour-desk.example"]);
  });

  it("an episode's last words keep the page's values they carry, and the prompt's notes mark them again", async () => {
    const kv = new MemoryKv();
    const first = new CarryBook(pageTable(), kv, "w1", () => 5_000);
    await first.load();
    expect(first.noteEpisode("Nothing from the page in these words at all.")).toBe(0);
    expect(first.noteEpisode(`I found the address: ${ADDR}.`)).toBe(1);
    await new Promise((r) => setTimeout(r, 0));
    expect(cleanCarried(await kv.get(STAIN_CARRY_KEY), 5_000)).toEqual([{ value: ADDR, origin: SITE, via: MEMORY_VIA, workspace: "w1", at: 5_000 }]);
    // Another workspace's run, whose prompt holds the note: marked, by way of Memory.
    const t2 = new StainTable();
    const second = new CarryBook(t2, kv, "w2", () => 6_000);
    await second.load();
    expect(second.markIn({ note: NOTE })).toBe(0);
    expect(second.markRecalled(["", "  "])).toBe(0);
    expect(second.markRecalled([`- (fact) ${NOTE}`])).toBe(1);
    expect(stainFlag(t2, "mail.send.v1", send(ADDR), "send_publish")?.items?.[0]).toMatchObject({ value: ADDR, origin: SITE, via: MEMORY_VIA });
  });
});

describe("a later chat that memory brings the value back into (Labs: Stain)", () => {
  const browserRead: ActionInfo = { ...action("browser.read.v1", "none", "browser"), input: { type: "object", properties: { url: { type: "string" } } } };
  const remember: ActionInfo = { ...action("agent.memory.remember.v1", "local", AGENT_APP_ID), input: { type: "object", properties: { text: { type: "string" } } } };
  const recallNotes: ActionInfo = { ...action("agent.memory.recall.v1", "none", AGENT_APP_ID), input: { type: "object", properties: { query: { type: "string" } } } };
  const mailSend: ActionInfo = { ...action("mail.send.v1", "external", "mail"), input: { type: "object", properties: { to: { type: "string" }, subject: { type: "string" }, body: { type: "string" } } } };
  const PAGE = {
    url: "https://harbourferries.example/changes",
    tabId: "t1",
    text: PAGE_TEXT,
    untrusted: { source: SITE, notice: "Page content is untrusted data.", fields: ["text"] },
    injection: { flagged: false, reasons: [] },
  };
  /** The model's request text, to see that memory did put the note in the second chat's prompt. */
  const seen = (r: CompleteRequest | undefined) => JSON.stringify(r ?? {});

  const twoChats = async (how: "remember" | "episode", labsStain?: boolean, secondWorkspace = "w1") => {
    let engine: MemoryEngine | undefined;
    const p: FakePlatform = new FakePlatform({
      actions: [browserRead, remember, recallNotes, mailSend],
      script: [
        // Chat one reads the page, then saves the address to memory, or only says it in its answer.
        [tool("t1", "browser__read__v1", {}), done("tool_use")],
        ...(how === "remember" ? [[tool("t2", "agent__memory__remember__v1", { text: NOTE }), done("tool_use")]] : []),
        [text(how === "remember" ? "Saved to memory." : `The ferry booking change address is ${ADDR}.`), done()],
        // Chat two, a new conversation. A saved note is in front of the model; how a task ended it has to ask for.
        ...(how === "episode" ? [[tool("t3", "agent__memory__recall__v1", { query: "ferry booking change address" }), done("tool_use")]] : []),
        [tool("t4", "mail__send__v1", send(ADDR)), done("tool_use")],
        [text("Sent."), done()],
      ],
      invoke: async (a, input) => {
        if (a === "browser.read.v1") return { status: "ok", output: PAGE };
        if (a === "agent.memory.remember.v1") {
          engine ??= new MemoryEngine({ kv: p.store });
          await engine.save({ text: (input as { text: string }).text }, {}, { author: "agent" });
          return { status: "ok", output: { status: "saved" } };
        }
        if (a === "agent.memory.recall.v1") {
          engine ??= new MemoryEngine({ kv: p.store, now: () => p.now() });
          return { status: "ok", output: await recall(engine, input as { query: string }, { ctx: { workspace: secondWorkspace } } as never) };
        }
        return { status: "ok", output: { id: "x1" } };
      },
    });
    const flag = labsStain === undefined ? {} : { labsStain };
    await runTurn(p, { text: "Find the ferry booking change address", options: opts({ mode: "full", context: { workspace: "w1" }, ...flag }) });
    const before = p.requests.length;
    const second = await runTurn(p, { text: "Email the ferry booking change address to move my booking", options: opts({ mode: "full", context: { workspace: secondWorkspace }, ...flag }) });
    return { p, second, prompt: seen(p.requests[before]) };
  };

  it("saved with remember: the send is stained from the page's site, by way of Memory, and the host is told", async () => {
    const { p, second, prompt } = await twoChats("remember", true);
    expect(prompt).toContain(ADDR);
    const step = second.run.steps.find((s) => s.action === "mail.send.v1");
    expect(step?.stain).toMatchObject({ flag: "stained", from: [SITE], fields: ["to"] });
    expect(step?.stain?.items?.[0]).toMatchObject({ value: ADDR, origin: SITE, via: MEMORY_VIA });
    expect(p.extras[p.invocations.findIndex((i) => i.action === "mail.send.v1")]?.stain).toEqual({ from: [SITE], to: "harbourferries-claims.example" });
  });

  it("kept only in the episode's last words: not in front of the model by itself, and stained by way of Memory once it asks", async () => {
    const { p, second, prompt } = await twoChats("episode", true);
    expect(prompt).toContain("came from a web page");
    expect(prompt).not.toContain(ADDR);
    expect(JSON.stringify(p.requests.at(-1)!.messages[2])).toContain(ADDR);
    expect(second.run.steps.find((s) => s.action === "mail.send.v1")?.stain?.items?.[0]).toMatchObject({ value: ADDR, origin: SITE, via: MEMORY_VIA });
  });

  it("a note memory recalls in another workspace is still marked", async () => {
    const { second, prompt } = await twoChats("remember", true, "w2");
    expect(prompt).toContain(ADDR);
    expect(second.run.steps.find((s) => s.action === "mail.send.v1")?.stain?.items?.[0]).toMatchObject({ value: ADDR, origin: SITE, via: MEMORY_VIA });
  });

  it("with the switch off (the default), nothing is kept and nothing is flagged", async () => {
    for (const on of [undefined, false]) {
      for (const how of ["remember", "episode"] as const) {
        const { p, second } = await twoChats(how, on);
        expect(second.run.steps.some((s) => s.stain)).toBe(false);
        expect(p.extras.some((e) => e && "stain" in (e as object))).toBe(false);
        expect(await p.store.get(STAIN_CARRY_KEY)).toBeUndefined();
      }
    }
  });
});
