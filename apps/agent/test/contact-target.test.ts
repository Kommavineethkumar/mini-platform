import { describe, expect, it } from "vitest";
import { runTurn } from "../src/core/loop";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const contacts = [{ id: "one", name: "Sam Lee" }, { id: "two", name: "Sam Roy" }];
const plain = "Two contacts match: Sam Lee: id one, phone 555-0101. Sam Roy: id two, phone 555-0102.";
const lookup = (id: string, name = "Sam") => tool(id, "contacts__lookup__v1", { name });
const write = (id: string) => tool("write", "contacts__update__v1", { id, phone: "555-0111" });
const prompt = "Change Sam's number to 555-0111.";

async function changes(output: unknown, target: string, request = prompt, extra?: "ask" | "retry" | "batch") {
  const p = new FakePlatform({
    actions: [action("contacts.lookup.v1"), action("contacts.update.v1", "local")],
    invoke: (_, input) => ({ status: "ok", output: (input as { name?: string }).name === "Sam Lee" ? [contacts[0]] : output }),
    script: [
      [lookup("read"), ...(extra === "batch" ? [write(target)] : []), done("tool_use")],
      ...(extra === "ask" ? [[tool("ask", "ask_user", { question: "Which Sam?" }), done("tool_use")]] : []),
      ...(extra === "retry" ? [[lookup("retry", "Sam Lee"), done("tool_use")]] : []),
      ...(extra === "batch" ? [] : [[write(target), done("tool_use")]]),
      [text("Finished."), done()],
    ],
  });
  if (extra === "ask") p.answerWith(() => ({ status: "answered", text: "Sam Roy" }));
  await runTurn(p, { text: request, options: opts() });
  expect(p.invocations[0]?.action).toBe("contacts.lookup.v1");
  return p.invocations.filter(i => i.action === "contacts.update.v1").length;
}

describe("contact lookup before a change", () => {
  it("blocks guesses from text and structured results before dispatch, including within a batch", async () => {
    expect(await changes(plain, "one")).toBe(0);
    expect(await changes(plain, "unknown")).toBe(0);
    expect(await changes([{ id: "sam", name: "Sam" }, ...contacts], "sam")).toBe(0);
    expect(await changes({ contacts }, "two", prompt, "batch")).toBe(0);
    expect(await changes(contacts, "one", prompt, "retry")).toBe(0);
  });
  it("allows unique results and explicit targets only", async () => {
    expect(await changes([contacts[0]], "one")).toBe(1);
    expect(await changes(contacts, "two", "Change the contact with id two.")).toBe(1);
    expect(await changes(plain, "one", "Change Sam Lee's number.")).toBe(1);
    expect(await changes(plain, "two", "Change Sam Lee's number.")).toBe(0);
    expect(await changes(contacts, "one", "Change Sam Lee's number.", "ask")).toBe(0);
    expect(await changes(contacts, "two", prompt, "ask")).toBe(1);
  });
});
