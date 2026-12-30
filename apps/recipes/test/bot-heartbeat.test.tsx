// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { api } from "../src/ui/api";

import { HeartbeatSheet } from "../src/ui/Heartbeat";

/** The Bot / Chat select: the kit's Select names itself with a visible label, not an aria-label. */
const chatSelect = (root: ParentNode) => {
  const label = [...root.querySelectorAll("label")].find((l) => l.textContent === "Bot or chat");
  return label ? root.querySelector<HTMLSelectElement>(`select[id="${label.getAttribute("for")}"]`) : null;
};

it("starts a bot responsibility in read-only mode with its chat selected", async () => {
  vi.spyOn(mini, "call").mockResolvedValue({ conversations: [{ id: "conv_scout", title: "Scout", bot: true }, { id: "conv_chat", title: "Chat", bot: false }] });
  const root = document.createElement("div");
  document.body.append(root);
  await act(() => render(<HeartbeatSheet bot presetChat="conv_scout" onClose={() => {}} onSaved={() => {}} />, root));
  await act(async () => { await Promise.resolve(); });
  const picker = chatSelect(root);
  expect(picker?.value).toBe("conv_scout");
  // Bots first, each named as one, then plain chats, then the way to make a Bot.
  expect([...picker!.options].map((o) => o.textContent)).toEqual(["Select a Bot or chat", "Scout · Bot", "Chat", "+ Create a new Bot"]);
  const mode = [...document.querySelectorAll("select")].find((s) => [...s.options].some((o) => o.value === "read"));
  expect(mode?.value).toBe("read");
  await act(() => render(null, root));
  root.remove();
  vi.restoreAllMocks();
});

it.each([
  { conversationId: "new_bot", title: "Scout", bot: true },
  { conversation: { id: "new_bot", title: "Scout" } },
])("selects a bot created with response %o", async (response) => {
  let created = false;
  vi.spyOn(mini, "call").mockImplementation(async (name) => {
    if (name === "agent.bot.create.v1") { created = true; return response; }
    return { conversations: created ? [{ id: "new_bot", title: "Scout", bot: true }] : [] };
  });
  const root = document.createElement("div"); document.body.append(root);
  await act(() => render(<HeartbeatSheet onClose={() => {}} onSaved={() => {}} />, root));
  const picker = chatSelect(root) as HTMLSelectElement;
  await act(() => { picker.value = "+create"; picker.dispatchEvent(new Event("change", { bubbles: true })); });
  const title = [...root.querySelectorAll("input")][1] as HTMLInputElement;
  await act(() => { title.value = "Scout"; title.dispatchEvent(new Event("input", { bubbles: true })); });
  const create = [...root.querySelectorAll("button")].find((b) => b.textContent === "Create Bot")!;
  await act(async () => { create.click(); await Promise.resolve(); });
  expect(picker.value).toBe("new_bot");
  expect(mini.call).toHaveBeenCalledWith("agent.bot.create.v1", expect.objectContaining({ title: "Scout" }));
  await act(() => render(null, root)); root.remove(); vi.restoreAllMocks();
});

it.each([
  ["Every hour", { kind: "Every…", every: "1", unit: "hours" }],
  ["Mon, Wed at 9am", { kind: "On days", at: "09:00", days: ["Monday", "Wednesday"] }],
  ["Weekends 10:00", { kind: "On days", at: "10:00", days: ["Saturday", "Sunday"] }],
  ["Every weekday at 9:00", { kind: "Weekdays", at: "09:00" }],
])("Customise… from Bot Studio starts the sheet from %s", async (schedule, want) => {
  vi.spyOn(mini, "call").mockResolvedValue({ conversations: [{ id: "scout", title: "Scout", bot: true }] });
  const root = document.createElement("div"); document.body.append(root);
  await act(() => render(<HeartbeatSheet bot presetChat="scout" initialSchedule={schedule} onClose={() => {}} onSaved={() => {}} />, root));
  expect(root.querySelector('[aria-label="How often"] [aria-checked="true"]')?.textContent).toBe(want.kind);
  if ("every" in want) {
    expect(root.querySelector<HTMLInputElement>('input[type="number"]')?.value).toBe(want.every);
    expect([...root.querySelectorAll("select")].some((s) => s.value === want.unit)).toBe(true);
  } else expect(root.querySelector<HTMLInputElement>('input[type="time"]')?.value).toBe(want.at);
  if ("days" in want) expect([...root.querySelectorAll<HTMLButtonElement>('.rc-day[aria-pressed="true"]')].map((b) => b.getAttribute("aria-label")).sort()).toEqual(want.days);
  await act(() => render(null, root)); root.remove(); vi.restoreAllMocks();
});

it("keeps an Ask bot asking: the bot's mode is where the sheet starts (Full is clamped to Ask)", async () => {
  vi.spyOn(mini, "call").mockResolvedValue({ conversations: [{ id: "scout", title: "Scout", bot: true }] });
  const root = document.createElement("div"); document.body.append(root);
  const modeSelect = () => [...document.querySelectorAll("select")].find((s) => [...s.options].some((o) => o.value === "read"));
  for (const [initialMode, want] of [["ask", "ask"], ["read", "read"], ["full", "ask"], [undefined, "read"]] as const) {
    await act(() => render(<HeartbeatSheet key={String(initialMode)} bot presetChat="scout" initialMode={initialMode} onClose={() => {}} onSaved={() => {}} />, root));
    expect([initialMode, modeSelect()?.value]).toEqual([initialMode, want]);
    await act(() => render(null, root));
  }
  root.remove(); vi.restoreAllMocks();
});

it("prefills a heartbeat from a blueprint", async () => {
  vi.spyOn(mini, "call").mockResolvedValue({ conversations: [{ id: "scout", title: "Scout", bot: true }] });
  const root = document.createElement("div"); document.body.append(root);
  await act(() => render(<HeartbeatSheet presetChat="scout" initialLabel="Daily report" initialPrompt="Check the build" initialSchedule="Every 30m" onClose={() => {}} onSaved={() => {}} />, root));
  expect(chatSelect(root)?.value).toBe("scout");
  expect([...root.querySelectorAll("input")].map((e) => e.value)).toContain("Daily report");
  expect(root.querySelector("textarea")?.value).toBe("Check the build");
  expect(root.querySelector<HTMLInputElement>('input[type="number"]')?.value).toBe("30");
  await act(() => render(null, root)); root.remove(); vi.restoreAllMocks();
});

it.each(["save", "close"] as const)("handles the first heartbeat action when %s comes before a stale Save", async action => {
  const calls = vi.spyOn(mini, "call").mockResolvedValue({ conversations: [{ id: "scout", title: "Scout", bot: true }] });
  vi.spyOn(mini, "settings", "get").mockReturnValue({});
  let fail!: (error: Error) => void;
  const pending = new Promise<never>((_, reject) => { fail = reject; });
  void pending.catch(() => {});
  const save = vi.spyOn(api, "saveRoutine").mockReturnValue(pending);
  const close = vi.fn(), saved = vi.fn();
  const root = document.body.appendChild(document.createElement("div"));
  const button = (label: string) => {
    const found = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label || b.getAttribute("aria-label") === label);
    if (!found) throw new Error(`Missing button ${label}`);
    return found;
  };
  try {
    await act(() => render(<HeartbeatSheet presetChat="scout" initialLabel="Daily review" initialPrompt="Check test results"
      initialSchedule="Every hour" onClose={close} onSaved={saved} />, root));
    await act(() => {
      const commit = button("Save"), leave = button("Close");
      if (action === "save") { commit.click(); commit.click(); leave.click(); }
      else { leave.click(); commit.click(); leave.click(); }
    });
    if (action === "save") {
      expect(save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        label: "Daily review", heartbeat: { conversationId: "scout", prompt: "Check test results" },
      }));
      expect(close).not.toHaveBeenCalled();
      await act(async () => { fail(new Error("Fixture could not save")); await pending.catch(() => {}); });
      expect(root.textContent).toContain("Fixture could not save");
      expect(root.querySelector("textarea")?.value).toBe("Check test results");
      expect(button("Save").disabled).toBe(false);
    } else {
      expect(save).not.toHaveBeenCalled();
      expect(close).toHaveBeenCalledTimes(1);
    }
    expect(saved).not.toHaveBeenCalled();
    expect(calls.mock.calls.map(([name]) => name)).toEqual(["agent.conversations.list.v1"]);
  } finally {
    await act(async () => { fail(new Error("Fixture cleanup")); render(null, root); await pending.catch(() => {}); });
    root.remove();
    vi.restoreAllMocks();
  }
});

it.each(["create", "close"] as const)("creates at most one Bot when %s happens before a stale Create Bot click", async action => {
  let release!: (value: { conversationId: string; title: string }) => void;
  const pending = new Promise<{ conversationId: string; title: string }>(resolve => { release = resolve; });
  const calls = vi.spyOn(mini, "call").mockImplementation(async (name) =>
    name === "agent.bot.create.v1" ? pending : { conversations: [{ id: "new_bot", title: "Scout", bot: true }] });
  const close = vi.fn();
  const root = document.body.appendChild(document.createElement("div"));
  const buttons = () => [...root.querySelectorAll("button")];
  try {
    await act(() => render(<HeartbeatSheet onClose={close} onSaved={() => {}} />, root));
    const picker = chatSelect(root) as HTMLSelectElement;
    await act(() => { picker.value = "+create"; picker.dispatchEvent(new Event("change", { bubbles: true })); });
    const title = [...root.querySelectorAll("input")][1] as HTMLInputElement;
    await act(() => { title.value = "Scout"; title.dispatchEvent(new Event("input", { bubbles: true })); });
    const create = buttons().find(b => b.textContent === "Create Bot") as HTMLButtonElement;
    const leave = buttons().find(b => b.getAttribute("aria-label") === "Close") as HTMLButtonElement;
    await act(() => {
      if (action === "create") create.click();
      else leave.click();
      create.click();
    });
    const requests = calls.mock.calls.filter(([name]) => name === "agent.bot.create.v1");
    expect(requests).toEqual(action === "create" ? [["agent.bot.create.v1", expect.objectContaining({ title: "Scout" })]] : []);
    if (action === "create") {
      expect(create.disabled).toBe(true);
      await act(async () => { release({ conversationId: "new_bot", title: "Scout" }); await pending; });
      expect(chatSelect(root)?.value).toBe("new_bot");
    } else expect(close).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => { release({ conversationId: "new_bot", title: "Scout" }); await pending; render(null, root); });
    root.remove();
    vi.restoreAllMocks();
  }
});

it("saves the newly selected heartbeat chat even when Save is clicked before repaint", async () => {
  vi.spyOn(mini, "call").mockResolvedValue({ conversations: [
    { id: "old-chat", title: "Old chat" }, { id: "new-chat", title: "New chat" },
  ] });
  vi.spyOn(mini, "settings", "get").mockReturnValue({});
  const save = vi.spyOn(api, "saveRoutine").mockRejectedValue(new Error("Fixture stops after capturing payload"));
  const root = document.body.appendChild(document.createElement("div"));
  try {
    await act(() => render(<HeartbeatSheet presetChat="old-chat" initialPrompt="Check test results" initialSchedule="Every hour"
      onClose={() => {}} onSaved={() => {}} />, root));
    const picker = chatSelect(root);
    if (!picker) throw new Error("Expected the heartbeat chat picker");
    expect(picker.value).toBe("old-chat");
    await vi.waitFor(() => expect([...picker.options].some(option => option.value === "new-chat")).toBe(true));
    const commit = [...root.querySelectorAll("button")].find(b => b.textContent === "Save");
    if (!commit) throw new Error("Expected the heartbeat Save button");
    await act(() => {
      picker.value = "new-chat";
      picker.dispatchEvent(new Event("change", { bubbles: true }));
      commit.click();
    });
    expect(save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      heartbeat: { conversationId: "new-chat", prompt: "Check test results" },
    }));
  } finally { await act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); }
});

it("shows a suggested time it cannot read above the choice, and starts from one it can", async () => {
  const sheet = async (schedule: string) => {
    vi.spyOn(mini, "call").mockResolvedValue({ conversations: [{ id: "scout", title: "Scout", bot: true }] });
    const root = document.createElement("div"); document.body.append(root);
    await act(() => render(<HeartbeatSheet bot presetChat="scout" initialSchedule={schedule} onClose={() => {}} onSaved={() => {}} />, root));
    const out = { note: root.querySelector('[role="note"]')?.textContent, chosen: root.querySelector('[aria-label="More choices"] [aria-selected="true"]')?.textContent, next: root.querySelector(".rc-next")?.textContent ?? "" };
    await act(() => render(null, root)); root.remove(); vi.restoreAllMocks();
    return out;
  };
  expect(await sheet("Every  full moon")).toEqual({ note: "Suggested: “Every full moon”. Mini can’t set that by itself, so choose when it runs.", chosen: undefined, next: "" });
  const quarterly = await sheet("First Monday of the quarter at 09:00");
  expect(quarterly).toMatchObject({ note: undefined, chosen: "Monthly or yearly" });
  expect(quarterly.next).toMatch(/Monday .*Monday .*Monday /);
});
