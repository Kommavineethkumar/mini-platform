// @vitest-environment happy-dom
// The "Continue a chat" sheet keeps its rare settings in a "More options" fold that is closed at rest,
// still reachable, and opens by itself when one of them is already set.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { type RoutineRow, api } from "../src/ui/api";
import { HeartbeatSheet } from "../src/ui/Heartbeat";

const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("Missing"); return x; };
const row = (o: Partial<RoutineRow> = {}): RoutineRow => ({
  id: "rt_chat", recipeId: "", kind: "heartbeat", label: "Morning check-in", inputs: {}, schedule: { kind: "daily", at: "09:00" },
  heartbeat: { conversationId: "conv_chat", prompt: "Any news?" }, mode: "ask", tzOffsetMinutes: 0, notify: "toast", allow: [],
  enabled: true, createdAt: 1, updatedAt: 1, history: [], ...o,
} as RoutineRow);

afterEach(() => { vi.restoreAllMocks(); });

async function sheet(props: Partial<Parameters<typeof HeartbeatSheet>[0]> = {}) {
  vi.spyOn(mini, "call").mockResolvedValue({ conversations: [{ id: "conv_chat", title: "Chat" }] });
  const root = document.createElement("div");
  document.body.append(root);
  await act(() => render(<HeartbeatSheet onClose={() => {}} onSaved={() => {}} {...props} />, root));
  await act(async () => { await Promise.resolve(); });
  const dialog = must(document.querySelector<HTMLElement>('[role="dialog"][aria-label="Chat routine"]'));
  const more = must(dialog.querySelector<HTMLDetailsElement>("details.rc-more"));
  const close = async () => { await act(() => render(null, root)); root.remove(); };
  return { dialog, more, close };
}

const labelled = (scope: ParentNode, text: string) => [...scope.querySelectorAll("label")].find((l) => l.textContent?.includes(text));

it("starts calm: the plain names show, and the rare settings sit in a closed More options fold", async () => {
  const { dialog, more, close } = await sheet();
  try {
    expect(more.open).toBe(false);
    expect(more.querySelector("summary")?.textContent).toBe("More options");
    expect(document.querySelector('[aria-label="Heartbeat routine"]')).toBeNull();
    expect(labelled(dialog, "Bot or chat")).toBeTruthy();
    // Everything that moved is still in the DOM and reachable inside the fold.
    expect(labelled(more, "Wait for Focus to end")).toBeTruthy();
    expect(labelled(more, "The agent may")).toBeTruthy();
    expect(more.textContent).toContain("Choose an event");
    expect(more.querySelector('[aria-label="Time zone"]')).toBeTruthy();
    expect([...more.querySelectorAll("button")].some((b) => b.textContent === "Use a custom schedule")).toBe(true);
  } finally { await close(); }
});

it.each([
  ["waits for Focus", row({ respectFocus: true })],
  ["runs on an event", row({ triggerOnEvent: "files.added", cooldownSec: 30 })],
  ["is read only on a chat", row({ mode: "read" })],
])("opens More options by itself when the routine %s", async (_name, routine) => {
  const { more, close } = await sheet({ routine });
  try { expect(more.open).toBe(true); } finally { await close(); }
});

it("stays closed for a Bot in its default read-only mode", async () => {
  const { more, close } = await sheet({ bot: true, presetChat: "conv_chat" });
  try { expect(more.open).toBe(false); } finally { await close(); }
});

it("a custom schedule is called Custom, with the cron format in words below it", async () => {
  const { dialog, close } = await sheet({ routine: row({ schedule: { kind: "cron", cron: "0 9 * * 1-5" } }) });
  try {
    const segments = [...dialog.querySelectorAll('[role="radiogroup"][aria-label="How often"] [role="radio"]')].map((t) => t.textContent);
    expect(segments).toContain("Custom");
    expect(segments).not.toContain("Cron");
    expect(labelled(dialog, "Custom schedule")).toBeTruthy();
    expect(dialog.textContent).toContain("Cron format: minute hour day month weekday");
  } finally { await close(); }
});

it("asks to pick a Bot or chat when none is chosen", async () => {
  const save = vi.spyOn(api, "saveRoutine");
  const { dialog, close } = await sheet();
  try {
    const prompt = must(dialog.querySelector<HTMLTextAreaElement>("textarea"));
    await act(() => { prompt.value = "Any news?"; prompt.dispatchEvent(new Event("input", { bubbles: true })); });
    const saveButton = must([...dialog.querySelectorAll("button")].find((b) => b.textContent === "Save"));
    await act(() => { saveButton.click(); });
    expect(dialog.querySelector('[role="alert"]')?.textContent).toBe("Pick a Bot or chat to continue.");
    expect(save).not.toHaveBeenCalled();
  } finally { await close(); }
});
