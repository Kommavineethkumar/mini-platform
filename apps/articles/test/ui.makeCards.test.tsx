// @vitest-environment happy-dom
// "Make flashcards" in an open article's More menu: what the Agent is handed, and that nothing goes without words to make cards from.
import { afterEach, expect, it, vi } from "vitest";
vi.mock("@mini/sdk", async () => (await import("./ui.setup")).sdk);
import { makeCardsFrom } from "../src/ui/makeCards";
import { all, host, must, press, row, start, stop } from "./ui.setup";

const item = () => all('[role^="menuitem"]').find((m) => m.textContent?.startsWith("Make flashcards"));
afterEach(() => stop());

it("hands over the title, the words and the address without what can carry a session", () => {
  const p = (text: string) => ({ t: "p" as const, spans: [{ text }] });
  expect(makeCardsFrom("https://a.example/tides?token=x", "Tides", [p("One."), p("Two.")])).toEqual({ intent: "ask.agent", data: { prompt: expect.stringContaining("the article “Tides”"), attachments: [{ kind: "page", title: "Tides", url: "https://a.example/tides", text: "One.\n\nTwo." }] } });
  expect(makeCardsFrom("https://a.example/tides", "Tides", [])).toBeNull();
});

it("opens the Agent with the article, on a press", async () => {
  await start();
  await press(row("post:tidepoolnotes:limpet"));
  await press("More for this article");
  await press(must(item()));
  expect(host.now.shared).toMatchObject([{ intent: "ask.agent", data: { prompt: expect.stringContaining("The limpet that goes home"), attachments: [{ kind: "page", text: expect.stringMatching(/^A limpet looks like/) }] } }]);
});
