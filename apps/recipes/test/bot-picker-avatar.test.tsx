// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { botLook } from "@mini/kit";
import { botsFromList } from "../src/core";
import { BotPicker } from "../src/ui/BotPicker";
import { api } from "../src/ui/api";

const row = (id: string, more: Record<string, unknown> = {}) => ({ id, title: id, role: "Helper", mode: "ask", enabled: true, paused: false, circuitState: "closed", ...more });

type Spy = { mock: { calls: unknown[][] } };
const PNG = "data:image/png;base64,AAAA";

/** The Agent's answers: the list, and a picture per bot id (a function may reject or answer anything). */
async function pick(bots: unknown[], value: string, pictures: Record<string, () => Promise<unknown>> = {}): Promise<{ root: HTMLElement; face: () => HTMLElement | null; calls: Spy }> {
  const calls = vi.spyOn(mini, "call").mockImplementation(((id: string, input: { botId?: string }) =>
    id === "agent.bot.picture.v1" ? (pictures[input.botId ?? ""]?.() ?? Promise.resolve({})) : Promise.resolve({ bots })) as never);
  const root = document.createElement("div");
  document.body.append(root);
  await act(() => render(<BotPicker label="Bot" value={value} onChange={() => {}} />, root));
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  return { root, face: () => root.querySelector<HTMLElement>(".mini-bot"), calls };
}
const hueOf = (el: HTMLElement | null) => el?.style.getPropertyValue("--bot-h");

afterEach(() => { document.body.innerHTML = ""; vi.restoreAllMocks(); });

it("keeps a bot's look and tagline from the list, and reads an older list without them", () => {
  const [a, b] = botsFromList({ bots: [row("a", { tagline: "Reads mail", look: { seed: "s1", hue: 210, glyph: "R", picture: true } }), row("b")] });
  expect(a).toMatchObject({ tagline: "Reads mail", look: { seed: "s1", hue: 210, glyph: "R" } });
  expect(a?.look).toEqual({ seed: "s1", hue: 210, glyph: "R", picture: true });
  expect(b?.look).toEqual({ seed: "b" });
  expect(b).not.toHaveProperty("tagline");
});

it("draws the chosen bot's avatar from the look the Agent returned, and its tagline", async () => {
  const { root, face } = await pick([row("a", { tagline: "Reads mail", look: { seed: "s1", hue: 210 } }), row("b", { look: { seed: "s2", hue: 40 } })], "a");
  expect(hueOf(face())).toBe("210");
  expect(root.textContent).toContain("Reads mail");
});

it("draws a different face for a different bot", async () => {
  const bots = [row("a", { look: { seed: "s1" } }), row("b", { look: { seed: "s2" } })];
  const first = await pick(bots, "a");
  const one = first.face()?.getAttribute("style");
  await act(() => render(null, first.root));
  const second = await pick(bots, "b");
  expect(one).toBeTruthy();
  expect(second.face()?.getAttribute("style")).not.toBe(one);
});

it("draws a bot the Agent listed without a look from its id", async () => {
  const { face } = await pick([row("conv_scout")], "conv_scout");
  expect(hueOf(face())).toBe(String(botLook("conv_scout").hue));
});

it("draws no avatar while no bot is chosen", async () => {
  const { face } = await pick([row("a")], "");
  expect(face()).toBeNull();
});

const pictureCalls = (calls: Spy) => calls.mock.calls.filter((c) => c[0] === "agent.bot.picture.v1").map((c) => c[1]);

it("asks for pictures only of bots that have one, with their botId", async () => {
  const { calls } = await pick([row("a", { look: { seed: "s1", picture: true } }), row("b", { look: { seed: "s2" } })], "a", { a: async () => ({ picture: PNG }) });
  expect(pictureCalls(calls)).toEqual([{ botId: "a" }]);
});

it("draws the chosen bot's picture as an image when one was read", async () => {
  const { root } = await pick([row("a", { look: { seed: "s1", picture: true } })], "a", { a: async () => ({ picture: PNG }) });
  expect(root.querySelector("img.mini-bot-pic")?.getAttribute("src")).toBe(PNG);
});

it("keeps the generated face when the picture read fails", async () => {
  const { root, face } = await pick([row("a", { look: { seed: "s1", hue: 210, picture: true } })], "a", { a: async () => { throw new Error("gone"); } });
  expect(root.querySelector("img.mini-bot-pic")).toBeNull();
  expect(hueOf(face())).toBe("210");
});

it("keeps the generated face when the answer is not a picture", async () => {
  const { root, face } = await pick([row("a", { look: { seed: "s1", hue: 210, picture: true } })], "a", { a: async () => ({ picture: "https://example.com/x.png" }) });
  expect(root.querySelector("img.mini-bot-pic")).toBeNull();
  expect(hueOf(face())).toBe("210");
});

it("shows the list at once from seeds, without waiting for a slow picture", async () => {
  const { root, face } = await pick([row("a", { look: { seed: "s1", hue: 210, picture: true } })], "a", { a: () => new Promise(() => {}) });
  expect(root.querySelector("button.mini-listbox")?.textContent).toContain("a");
  expect(hueOf(face())).toBe("210");
  expect(root.textContent).not.toContain("Loading bots");
});

const openList = async (root: HTMLElement) => {
  await act(async () => { root.querySelector<HTMLElement>("button.mini-listbox")?.click(); });
  return [...document.querySelectorAll<HTMLElement>('[role="listbox"] [role="option"]')];
};

it("opens a list of bots, each with its face, its name and its role and mode, and chooses one", async () => {
  const onChange = vi.fn();
  vi.spyOn(mini, "call").mockImplementation((() => Promise.resolve({ bots: [row("a", { look: { seed: "s1", hue: 210 } }), row("b", { title: "Ledger", look: { seed: "s2", hue: 40 } })] })) as never);
  const root = document.createElement("div");
  document.body.append(root);
  await act(() => render(<BotPicker label="Bot" value="" optional onChange={onChange} />, root));
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  const rows = await openList(root);
  expect(rows.map((r) => r.textContent)).toEqual(expect.arrayContaining([expect.stringContaining("No Bot"), expect.stringContaining("Helper · ask mode")]));
  expect(rows.filter((r) => r.querySelector(".mini-bot")).map((r) => hueOf(r.querySelector<HTMLElement>(".mini-bot")))).toEqual(["210", "40"]);
  await act(async () => { rows.find((r) => r.textContent?.includes("Ledger"))?.click(); });
  expect(onChange).toHaveBeenCalledWith("b", "Ledger");
});

it("tells a bot that cannot run in its row and cannot be newly chosen, and keeps a saved bot that left the list", async () => {
  const onChange = vi.fn();
  vi.spyOn(mini, "call").mockImplementation((() => Promise.resolve({ bots: [row("a", { enabled: false })] })) as never);
  const root = document.createElement("div");
  document.body.append(root);
  await act(() => render(<BotPicker label="Bot" value="gone" savedTitle="Old" onChange={onChange} />, root));
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  expect(root.querySelector("button.mini-listbox")?.textContent).toContain("Old · not in the list");
  const rows = await openList(root);
  const a = rows.find((r) => r.textContent?.includes("Unavailable"));
  expect((a as HTMLButtonElement | undefined)?.disabled).toBe(true);
  await act(async () => { a?.click(); });
  expect(onChange).not.toHaveBeenCalled();
});

it("can retry a temporarily unavailable Bot list without closing its containing editor", async () => {
  const bots = vi.spyOn(api, "bots")
    .mockRejectedValueOnce(new Error("Agent is temporarily unavailable"))
    .mockResolvedValue(botsFromList({ bots: [row("saved-bot"), row("new-bot")] }));
  const onChange = vi.fn();
  const root = document.body.appendChild(document.createElement("div"));
  try {
    await act(() => render(<BotPicker label="Bot" value="saved-bot" savedTitle="Saved bot" onChange={onChange} />, root));
    await vi.waitFor(() => expect(root.textContent).toContain("The Agent app isn't available"));
    expect(root.querySelector("button.mini-listbox")?.textContent).toContain("Saved bot");
    const retry = [...root.querySelectorAll("button")].find(button => button.textContent?.trim() === "Retry listing Bots");
    expect(retry).toBeDefined();
    await act(() => { retry?.click(); retry?.click(); });
    await vi.waitFor(() => expect(root.textContent).not.toContain("The Agent app isn't available"));
    expect(bots).toHaveBeenCalledTimes(2);
    expect(onChange).not.toHaveBeenCalled();
    const rows = await openList(root);
    const newBot = rows.find(row => row.textContent?.includes("new-bot"));
    expect(newBot).toBeDefined();
    await act(() => newBot?.click());
    expect(onChange).toHaveBeenCalledExactlyOnceWith("new-bot", "new-bot");
  } finally { await act(() => render(null, root)); root.remove(); }
});
