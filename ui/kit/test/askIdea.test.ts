// "Ask the Agent …" in an app: always a draft, the shared idea's words or the app's own, and a plain line when nothing answers.
import { AGENT_IDEAS } from "@mini/types";
import { expect, it, vi } from "vitest";
import { askTheAgent } from "../src/askIdea";

it("hands over the idea's words, or the app's own, in a new chat", async () => {
  const send = vi.fn(async () => ({ ok: true, status: "ok" })), tell = vi.fn();
  await askTheAgent(send, "plan-day", tell);
  await askTheAgent(send, "What is left for Goa?", tell);
  expect(send.mock.calls).toEqual([
    [{ intent: "ask.agent", data: { prompt: AGENT_IDEAS.find((i) => i.id === "plan-day")!.prompt, chat: "new" } }],
    [{ intent: "ask.agent", data: { prompt: "What is left for Goa?", chat: "new" } }],
  ]);
  expect(tell).not.toHaveBeenCalled();
});

it("says what went wrong, and nothing when the person stopped it", async () => {
  const said = async (r: () => Promise<object>) => { const tell = vi.fn(); await askTheAgent(r as never, "plan-day", tell); return tell.mock.calls.flat(); };
  expect(await said(async () => ({ status: "none" }))).toEqual(["The Agent is not installed. You can add it from the Library."]);
  expect(await said(async () => ({ status: "error", error: { message: "Too long." } }))).toEqual(["Too long."]);
  expect(await said(async () => { throw new Error("x"); })).toEqual(["The Agent could not be opened. Try again."]);
  expect(await said(async () => ({ status: "cancelled" }))).toEqual([]);
});
