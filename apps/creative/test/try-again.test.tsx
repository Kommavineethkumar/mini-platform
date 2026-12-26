// @vitest-environment happy-dom
// Try again on a change that did not get through: a vote, a reaction, a label or a move is made once more by the button in the
// line that says it failed, against the board as it is by then, and never twice.
import { CollabError } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { voteId, type Card, type Item } from "../src/model";
import { mayPass } from "../src/tryAgain";
import { sharedRoom } from "./support/sharedRoom";

const fx = vi.hoisted(() => ({ room: null as unknown }));
vi.mock("@mini/sdk", async (original) => ({
  ...(await original<object>()),
  mini: {
    collab: { scope: () => ({ kind: "workspace", key: "k", label: { workspace: "Team" } }), onScope: () => () => {}, room: async () => fx.room },
    settings: { labsReactions: true }, on: () => () => {}, ui: { setTitle: () => {} },
  },
  liveSession: () => ({ snapshot: () => null, subscribe: () => () => {}, close() {}, lookAt: vi.fn() }),
}));
const { Session } = await import("../src/Session");

const asha = { id: "me", name: "Asha" }, ben = { id: "u2", name: "Ben" };
const card = (text: string, lane = "ideas"): Card => ({ t: "card", text, lane, by: ben, at: 1 });
const lost = () => new CollabError("collab_offline", "The shared change was not confirmed.");

let root: HTMLDivElement, shared: ReturnType<typeof sharedRoom>;
beforeEach(async () => {
  localStorage.clear();
  root = document.body.appendChild(document.createElement("div"));
  shared = sharedRoom([{ id: "c1", value: card("Hack week") }, { id: "c2", value: card("Customer day") }]);
  fx.room = shared.as(asha);
  await act(async () => { render(<Session opening={{ session: "s1", title: "Offsite", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await vi.waitFor(() => expect(onBoard("c1")).toBeTruthy());
});
afterEach(async () => { await act(() => render(null, root)); document.body.innerHTML = ""; });

const onBoard = (id: string) => root.querySelector<HTMLElement>(`[data-card="${id}"]`);
const line = () => root.querySelector<HTMLElement>(".creative-notice");
const again = () => [...(line()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent?.trim() === "Try again");
const press = (el: Element | null | undefined) => act(async () => { expect(el, "something to press").toBeTruthy(); (el as HTMLElement).click(); });
const key = (id: string, k: string) => act(async () => { onBoard(id)?.focus(); onBoard(id)?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
const cardNow = (id: string) => shared.value(id) as Card | undefined;

describe("which failures may pass", () => {
  it("offers it for a change that did not get through, never for one that was refused", () => {
    expect(mayPass(lost())).toBe(true);
    expect(mayPass(new Error("Unknown"))).toBe(true);
    expect(mayPass({ code: "upstream_error" })).toBe(true);
    for (const e of [new CollabError("collab_forbidden", "No"), new CollabError("collab_closed", "No"), { collabCode: "collab_conflict" }, { code: "forbidden" }, { code: "invalid_input" }]) expect(mayPass(e)).toBe(false);
  });
});

describe("Try again in the line of a failed change", () => {
  it("counts the vote on the second try, puts the line away and gives the card the keyboard", async () => {
    shared.gate.fail = lost();
    await press(onBoard("c1")?.querySelector(".vote"));
    await vi.waitFor(() => expect(again()).toBeTruthy());
    expect(line()?.textContent).toContain("Your vote was not counted: The shared change was not confirmed.");
    // The words do not say again what the button says.
    expect(line()?.textContent?.match(/Try again/g)).toHaveLength(1);
    delete shared.gate.fail;
    await press(again());
    await vi.waitFor(() => expect(shared.value(voteId("c1", "me"))).toMatchObject({ t: "vote", card: "c1" }));
    await vi.waitFor(() => expect(line()).toBeNull());
    expect(document.activeElement).toBe(onBoard("c1"));
  });

  it("does not take the vote back when the first one was counted after all", async () => {
    shared.gate.fail = lost();
    await press(onBoard("c1")?.querySelector(".vote"));
    await vi.waitFor(() => expect(again()).toBeTruthy());
    delete shared.gate.fail;
    await act(() => shared.write([{ op: "set", id: voteId("c1", "me"), value: { t: "vote", card: "c1", by: asha, at: 5 } as Item }]));
    await press(again());
    await vi.waitFor(() => expect(line()).toBeNull());
    expect(shared.value(voteId("c1", "me"))).toMatchObject({ at: 5 });
  });

  it("moves the card, and leaves it alone when somebody has moved it since", async () => {
    shared.gate.fail = lost();
    await key("c1", "2");
    await vi.waitFor(() => expect(again()).toBeTruthy());
    delete shared.gate.fail;
    await press(again());
    await vi.waitFor(() => expect(cardNow("c1")?.lane).toBe("shortlist"));

    shared.gate.fail = lost();
    await key("c2", "2");
    await vi.waitFor(() => expect(again()).toBeTruthy());
    delete shared.gate.fail;
    await act(() => shared.write([{ op: "set", id: "c2", value: card("Customer day", "parked") }]));
    await press(again());
    await vi.waitFor(() => expect(line()).toBeNull());
    expect(cardNow("c2")?.lane).toBe("parked");
  });

  it("puts the label on", async () => {
    shared.gate.fail = lost();
    await key("c1", "l");
    await vi.waitFor(() => expect(again()).toBeTruthy());
    delete shared.gate.fail;
    await press(again());
    await vi.waitFor(() => expect(cardNow("c1")?.label).toBe("idea"));
  });

  it("says when the card has gone meanwhile", async () => {
    shared.gate.fail = lost();
    await press(onBoard("c1")?.querySelector(".vote"));
    await vi.waitFor(() => expect(again()).toBeTruthy());
    delete shared.gate.fail;
    await act(() => shared.write([{ op: "del", id: "c1" }]));
    await press(again());
    await vi.waitFor(() => expect(line()?.textContent).toContain("That card is not in this session any more."));
  });

  it("has no button where the change was refused", async () => {
    shared.gate.fail = new CollabError("collab_forbidden", "You can only view this session.");
    await press(onBoard("c1")?.querySelector(".vote"));
    await vi.waitFor(() => expect(line()?.textContent).toContain("Your vote was not counted"));
    expect(again()).toBeUndefined();
  });
});
