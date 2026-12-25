import { expect, it, vi } from "vitest";
import { askForCards, CARDS_TEXT_MAX, makeCardsRequest } from "../src/makeCards";

const note = { thing: "note" as const, title: "Cells", from: { kind: "note" as const, id: "n1" } };

it("hands over the words with the way back, and names a note by its id", () => {
  expect(makeCardsRequest({ ...note, text: " Ribosomes build proteins. " })).toEqual({ intent: "ask.agent", data: { prompt: expect.stringContaining("from the note “Cells”"), attachments: [{ kind: "text", title: "Cells", text: "Note id: n1\n\nRibosomes build proteins.", from: note.from }] } });
  expect(makeCardsRequest({ thing: "article", title: "Tides", text: "One.", from: { kind: "page", url: "https://a.example/t?token=x" } })?.data.attachments).toEqual([{ kind: "page", title: "Tides", url: "https://a.example/t", text: "One." }]);
});
it("has nothing to hand over without words or a place", () => {
  expect(makeCardsRequest({ ...note, text: "  " })).toBeNull();
  expect(makeCardsRequest({ ...note, text: "a", from: { kind: "page", url: "file:///x" } })).toBeNull();
});
it("says so when a long text is cut, and stays within what the Agent takes", () => {
  const text = makeCardsRequest({ ...note, text: "a".repeat(CARDS_TEXT_MAX + 5) })?.data.attachments[0].text ?? "";
  expect(text).toContain("(This is the start of the note. The rest is not here.)");
  expect(text.length).toBeLessThan(40_000);
});
it("answers what to say when the Agent did not open", async () => {
  const ask = makeCardsRequest({ ...note, text: "a" }), send = vi.fn();
  if (!ask) throw new Error("no request");
  const said = (r: unknown) => { send.mockImplementationOnce(async () => { if (r instanceof Error) throw r; return r; }); return askForCards({ intents: { send } }, ask); };
  expect(await said({ ok: true, status: "ok" })).toBeNull();
  expect(await said({ ok: false, status: "cancelled" })).toBeNull();
  expect(await said({ ok: false, status: "none" })).toContain("it is not here");
  expect(await said({ ok: false, status: "pending" })).toContain("Requests");
  expect(await said(new Error("gone"))).toBe("Could not open the Agent. Try again.");
});
