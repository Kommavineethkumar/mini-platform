// @vitest-environment happy-dom
// A change "What went wrong?" suggested, in Bot Studio (src/ui/bots/SuggestedFix.tsx): it lands in Behaviour's unsaved draft,
// Save keeps a version as any save does, and Restore takes it back.
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import type { BotVersion } from "../src/core/bot-history";
import { K } from "../src/core/store";
import { studioHarness } from "./studioHarness";

const h = studioHarness();
const box = () => {
  const el = h.panel("builder").querySelector<HTMLTextAreaElement>("textarea.bs-instructions");
  if (!el) throw new Error("no instructions");
  return el;
};
const suggest = (c: Awaited<ReturnType<typeof h.setup>>["c"], botId: string, find: string, replace: string) => act(() => { c.set({ studioFix: { botId, find, replace } }); });

it("is typed in, said and marked unsaved; the bot is not changed until Save, and Restore undoes it", async () => {
  const { c, data, scout } = await h.setup();
  await suggest(c, scout, "brief", "very brief");
  await h.open(c, scout, "builder");
  expect(box().value).toBe("Be very brief");
  // The cursor is after it, with nothing selected: selected text opens Mini's text menu over the box.
  expect([box().selectionStart, box().selectionEnd]).toEqual([13, 13]);
  expect(h.panel("builder").textContent).toContain("Changed in the instructions: “very brief”");
  expect(document.activeElement).toBe(box());
  expect(h.panel("builder").textContent).toContain("Nothing is saved until you press Save.");
  expect(h.unsavedTabs()).toEqual(["Behaviour"]);
  expect(h.stored(data, scout)?.botInstructions).toBe("Be brief");
  expect(c.state.studioFix).toBeUndefined();

  await h.click(h.button("Save bot settings"));
  expect(h.stored(data, scout)?.botInstructions).toBe("Be very brief");
  const kept = data.get(K.botHistory(scout)) as BotVersion[];
  expect(kept.map((v) => v.settings.botInstructions)).toEqual(["Be very brief", "Be brief"]);

  await act(async () => { await c.restoreBotVersion(scout, kept[1]?.at ?? 0); });
  expect(h.stored(data, scout)?.botInstructions).toBe("Be brief");
});

it("goes on top of what is already typed there, and changes nothing when it no longer fits", async () => {
  const { c, data, scout } = await h.setup();
  await h.open(c, scout, "builder");
  await h.type(box(), "Be brief and kind");
  await suggest(c, scout, "brief", "short");
  await h.settle();
  expect(box().value).toBe("Be short and kind");
  await suggest(c, scout, "brief", "long");
  await h.settle();
  expect(box().value).toBe("Be short and kind");
  expect(h.panel("builder").querySelector('[role="alert"]')?.textContent).toContain("does not fit these instructions any more");
  expect(h.stored(data, scout)?.botInstructions).toBe("Be brief");
});

it("is for the one bot it was made for, and does not wait for a later visit once Bot Studio closes", async () => {
  const { c, relay, scout } = await h.setup();
  await suggest(c, relay, "Hand", "Give");
  await h.open(c, scout, "builder");
  expect(box().value).toBe("Be brief");
  await act(() => { c.closeBotStudio(); });
  expect(c.state.studioFix).toBeUndefined();
});

it("opens from the real controller: it reads the run, asks no model, and offers no model it has no price for", async () => {
  const { c, scout } = await h.setup();
  await c.store.saveRun({
    id: "r1", conversationId: scout, title: "Look", prompt: "Look at the inbox.", status: "error", startedAt: 1000, endedAt: 2000, mode: "ask", research: false, maxSteps: 25,
    segments: [], steps: [], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui",
  } as never);
  await act(async () => { await c.openDiagnose("r1"); });
  expect(c.state.diagnose).toMatchObject({ phase: "ready", on: false, problem: "none_known", bot: { id: scout, name: "Scout" } });
  expect(c.state.diagnose?.sends?.user).toContain("Be brief");
  await act(async () => { c.diagnoseAct((a) => a.close()); });
  expect(c.state.diagnose).toBeUndefined();
});
