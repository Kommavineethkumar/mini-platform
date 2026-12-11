// @vitest-environment happy-dom
// Flow VOI-01: the voice rim. A thin listening light runs inside the window's edge exactly while Voice listens with the microphone on
// (its published `voice.session`), and goes out when it stops, is muted or the session ends. Display only, never in the pointer's way;
// still under Reduce Motion (voice.css).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { followVoiceSession, resetTalkPointForTests } from "../../state/talkPointLive";
import { VoiceRim } from "./VoiceRim";

const VOICE = "dev.mini.voice";
let root: HTMLElement | null = null;
const mount = async () => {
  root = document.createElement("div");
  document.body.appendChild(root);
  const el = root;
  await act(() => render(h(VoiceRim, {}), el));
};
const rim = () => document.querySelector<HTMLElement>('[data-testid="voice-rim"]');
const state = (s: Record<string, unknown> | undefined, app = VOICE) => act(() => { followVoiceSession("voice.session", app, s); });
afterEach(async () => { const el = root; if (el) { await act(() => render(null, el)); el.remove(); root = null; } resetTalkPointForTests(); });

it("is lit only while Voice listens, and goes out when it stops, mutes or ends", async () => {
  await mount();
  expect(rim()).toBeNull();
  await state({ phase: "ready", face: "ready", n: 1 });
  expect(rim()).toBeNull();
  await state({ phase: "listening", face: "listening", n: 1 });
  expect(rim()).not.toBeNull();
  expect(rim()?.getAttribute("aria-hidden")).toBe("true");
  await state({ phase: "listening", face: "muted", muted: true, n: 1 });
  expect(rim()).toBeNull();
  await state({ phase: "listening", face: "listening", n: 1 });
  expect(rim()).not.toBeNull();
  await state({ phase: "thinking", face: "thinking", n: 1 });
  expect(rim()).toBeNull();
  await state({ phase: "listening", face: "listening", n: 2 });
  await state(undefined); // Voice went away
  expect(rim()).toBeNull();
});

it("follows only the Voice app's session", async () => {
  await mount();
  await state({ phase: "listening", face: "listening", n: 1 }, "dev.mini.other");
  expect(rim()).toBeNull();
});

it("never takes the pointer, uses the kit's listening colour and is still under Reduce Motion", () => {
  const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "voice.css"), "utf8");
  const block = css.slice(css.indexOf(".voice-rim {"), css.indexOf("@keyframes voice-rim-in"));
  expect(block).toContain("pointer-events: none");
  expect(block).toContain("var(--ok)");
  expect(css).toMatch(/:root\[data-motion="reduced"\] \.voice-rim \{ animation: none; \}/);
  expect(css).toMatch(/prefers-reduced-motion: reduce\) \{ :root:not\(\[data-motion="full"\]\) \.voice-rim \{ animation: none; \}/);
});
