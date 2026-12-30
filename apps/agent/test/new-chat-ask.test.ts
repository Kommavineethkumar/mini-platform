// "New chat" pressed in Mini's bar while the Agent is still opening: it waits for the chats and then starts, in place of never being heard.
import { readFileSync } from "node:fs";
import { fileURLToPath, URL as NodeURL } from "node:url";
import { describe, expect, it } from "vitest";
import { answerNewChat } from "../src/ui/newChatAsk";

describe("the bar's New chat", () => {
  it("is heard while the chats are read, and starts a new chat only after them", async () => {
    const did: string[] = [];
    let ask = async (): Promise<unknown> => "nobody listens";
    const ready = answerNewChat({ handle: (_action, fn) => { ask = fn; } }, { newChat: () => did.push("new chat") });
    const early = ask().then((r) => { did.push("answered"); return r; });
    await new Promise((r) => setTimeout(r, 0));
    expect(did).toEqual([]);
    did.push("chats read");
    ready();
    expect(await early).toEqual({ started: true });
    expect(did).toEqual(["chats read", "new chat", "answered"]);
    expect(await ask()).toEqual({ started: true });
  });

  it("the view listens before it waits for its chats", () => {
    const src = readFileSync(fileURLToPath(new NodeURL("../src/main.tsx", import.meta.url)), "utf8");
    const listens = src.indexOf("answerNewChat(mini, c)"), waits = src.indexOf("await c.claimArrival(");
    expect(listens).toBeGreaterThan(0);
    expect(waits).toBeGreaterThan(listens);
  });
});
