// @vitest-environment happy-dom
// A title or a card's words cut to what is kept never end in half an emoji: the host refuses such text, so the session would not start.
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { CollabRoomState } from "@mini/kit";
import { copyTitle } from "../src/duplicate";
import { readBegin } from "../src/handoff";
import { Home } from "../src/Home";
import { cardWords, linkMedia, peekOf } from "../src/media";
import { LIMITS, parseParams, type SessionInfo } from "../src/model";
import { remixTitle } from "../src/remix";
import type { Room } from "../src/rooms";

vi.mock("@mini/sdk", async original => ({ ...(await original<object>()), mini: { ui: {} } }));

const HALF = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
/** `n` letters and then smileys to well past any limit. */
const party = (n: number) => "a".repeat(n) + "🎉".repeat(300);

it("starts a session from a long pasted title with an emoji where it is cut", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const update = vi.fn(async (_id: string, _v: SessionInfo) => ({}));
  const room = { scope: { kind: "personal", key: "k", label: { workspace: "k" } }, status: "live", update } as unknown as Room<SessionInfo>;
  const state = { entries: [], peers: [], status: "live", readOnly: false } as unknown as CollabRoomState<SessionInfo, unknown>;
  try {
    await act(() => render(<Home room={room} state={state} error={null} now={Date.now()} onOpen={() => {}} />, root));
    const input = root.querySelector<HTMLInputElement>("form.new input");
    if (!input) throw new Error("no title field");
    await act(() => { input.value = party(LIMITS.title - 1); input.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { root.querySelector("form.new")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(update).toHaveBeenCalledTimes(1);
    const title = update.mock.calls[0]?.[1].title ?? "";
    expect(title).toBe("a".repeat(LIMITS.title - 1));
  } finally { await act(() => render(null, root)); root.remove(); }
});

it("cuts copies, remixes, sent titles, links and files by whole characters, wherever the cut falls", () => {
  for (let n = 0; n < 2; n++) {
    const file = new File(["x"], `${party(n)}.pdf`, { type: "application/pdf" });
    for (const words of [copyTitle(party(n)), remixTitle(party(n)), parseParams({ session: "s-1", title: party(n), kind: "meeting" })?.title,
      linkMedia("https://example.com/", party(n))?.title, cardWords({ kind: "file", file }), peekOf(party(n)), readBegin({ begin: { title: party(n) } })?.title]) {
      expect(words).toBeTruthy();
      expect(words).not.toMatch(HALF);
    }
  }
});
