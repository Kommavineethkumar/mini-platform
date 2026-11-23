// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { botLook } from "@mini/kit";
import { botsFromList } from "../src/core";
import { BotPicker } from "../src/ui/BotPicker";

const row = (id: string, more: Record<string, unknown> = {}) => ({ id, title: id, role: "Helper", mode: "ask", enabled: true, paused: false, circuitState: "closed", ...more });

async function pick(bots: unknown[], value: string): Promise<{ root: HTMLElement; face: () => HTMLElement | null }> {
  vi.spyOn(mini, "call").mockResolvedValue({ bots });
  const root = document.createElement("div");
  document.body.append(root);
  await act(() => render(<BotPicker label="Bot" value={value} onChange={() => {}} />, root));
  await act(async () => { await Promise.resolve(); });
  return { root, face: () => root.querySelector<HTMLElement>(".mini-bot") };
}
const hueOf = (el: HTMLElement | null) => el?.style.getPropertyValue("--bot-h");

afterEach(() => { document.body.innerHTML = ""; vi.restoreAllMocks(); });

it("keeps a bot's look and tagline from the list, and reads an older list without them", () => {
  const [a, b] = botsFromList({ bots: [row("a", { tagline: "Reads mail", look: { seed: "s1", hue: 210, glyph: "R", picture: true } }), row("b")] });
  expect(a).toMatchObject({ tagline: "Reads mail", look: { seed: "s1", hue: 210, glyph: "R" } });
  expect(a?.look).not.toHaveProperty("picture");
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
