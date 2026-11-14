import { beforeEach, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";

const tabs = signal({ tabs: [{ id: "a", url: "https://source.example/", title: "Source" }] });
const send = vi.fn(), openView = vi.fn(), call = vi.fn(), evalIn = vi.fn(), quietToast = vi.fn();
vi.mock("./mini", () => ({ mini: { intents: { send }, ui: { openView }, call } }));
vi.mock("./pages", () => ({ evalIn }));
vi.mock("./state", () => ({ tabs }));
vi.mock("./live", () => ({ quietToast }));
const { sharePageAction } = await import("./integrations");
beforeEach(() => { vi.resetAllMocks(); send.mockResolvedValue({ ok: true }); evalIn.mockResolvedValue("Page text"); });

it("attaches page context when asking the Agent", async () => {
  await sharePageAction("a", "askPage");
  expect(send).toHaveBeenCalledWith({ intent: "ask.agent", data: { prompt: "Help me understand Source", attachments: [{ kind: "page", title: "Source", url: "https://source.example/", text: "Page text" }] } });
  expect(evalIn).toHaveBeenCalledTimes(1);
});
it("keeps selection whitespace and its source when clipping to Notes", async () => {
  await sharePageAction("a", "noteSelection", "function test() {\n  return 1;\n}");
  expect(send).toHaveBeenCalledWith({ intent: "create.note", data: { title: "Source", text: "Source\nhttps://source.example/\n\nfunction test() {\n  return 1;\n}" } });
});
it("opens selected code as an Editor draft with its source", async () => {
  await sharePageAction("a", "editor", "const x = 1;");
  expect(openView).toHaveBeenCalledWith({ app: "dev.mini.editor", view: "main", slot: "pane", params: { draft: { title: "Source", text: "const x = 1;", sourceUrl: "https://source.example/" } } });
});
it("opens a recipe without waiting for a busy page to evaluate", async () => {
  evalIn.mockReturnValue(new Promise(() => {}));
  await sharePageAction("a", "recipe");
  expect(evalIn).not.toHaveBeenCalled();
  expect(openView).toHaveBeenCalledWith(expect.objectContaining({ app: "dev.mini.recipes", params: { recipeId: "summarise-page", inputs: { url: "https://source.example/" } } }));
});
it("limits Voice requests and reports an unavailable Voice app quietly", async () => {
  await sharePageAction("a", "speak", "x".repeat(2001)); expect(call).not.toHaveBeenCalled();
  call.mockRejectedValueOnce(new Error("Unavailable"));
  await sharePageAction("a", "speak", "Read this");
  expect(call).toHaveBeenCalledWith("voice.speak.v1", { text: "Read this" });
  expect(quietToast).toHaveBeenLastCalledWith("Voice is unavailable right now.");
});
