// @vitest-environment happy-dom
// Addresses in a card's words: short to read, whole to keep, and opened by a press that does nothing else to the card.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { namedLink, shortLinks, wordParts } from "../src/CardWords";
import { Session } from "../src/Session";

const fx = vi.hoisted(() => ({ room: undefined as unknown, send: vi.fn(async (_: unknown) => ({ ok: true })) }));
vi.mock("@mini/sdk", async original => ({
  ...(await original<object>()),
  mini: {
    collab: { scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {}, room: async () => fx.room },
    settings: {}, on: () => () => {}, ui: { setTitle: () => {} }, intents: { send: fx.send },
  },
  liveSession: () => ({
    snapshot: () => ({ state: null, phase: "idle", people: [], hands: [], bursts: [], me: { id: "me", name: "Rico", hand: false, host: false }, hostHere: false, canStart: true, canControl: false, canTakeOver: false }),
    subscribe: () => () => {}, close() {}, spotlight: vi.fn(async () => ({ ok: true })), lookAt: vi.fn(),
  }),
}));

describe("the parts of a card's words", () => {
  it("draws an address as its site and page, and leaves the full stop to the sentence", () => {
    expect(wordParts("See https://www.example.com/plans/summer-trip?ref=abc. Then vote")).toEqual([
      { text: "See " }, { text: "example.com › plans › summer trip", url: "https://www.example.com/plans/summer-trip?ref=abc" }, { text: ". Then vote" },
    ]);
    expect(wordParts("(https://example.com/a_(b))")).toEqual([{ text: "(" }, { text: "example.com › a (b)", url: "https://example.com/a_(b)" }, { text: ")" }]);
    expect(wordParts("(at https://example.com)")).toEqual([{ text: "(at " }, { text: "example.com", url: "https://example.com" }, { text: ")" }]);
  });
  it("leaves words alone that only look like an address, and an address with a password in it", () => {
    for (const t of ["", "Hack week", "ftp://example.com", "javascript://alert(1)", "https://", "https://me:secret@example.com/x"]) expect(wordParts(t)).toEqual([{ text: t }]);
    expect(shortLinks("Read https://example.com/a and https://example.com/b")).toBe("Read example.com › a and example.com › b");
  });
  it("names a pasted link by its page only when the name came with it", () => {
    const url = "https://example.com/plans/42";
    expect(namedLink(` ${url}\n`, `<a href="${url}">Summer trip</a>`)).toBe(`Summer trip\n${url}`);
    expect(namedLink(url, `<a href="${url}">${url}</a>`)).toBeNull();
    expect(namedLink(url, `<a href="https://other.example/x">Summer trip</a>`)).toBeNull();
    expect(namedLink(url, "")).toBeNull();
    expect(namedLink("Summer trip", `<a href="${url}">Summer trip</a>`)).toBeNull();
  });
});

describe("on the board", () => {
  let root: HTMLDivElement;
  const url = "https://example.com/plans/summer-trip";
  const update = vi.fn(async () => {});
  beforeEach(async () => {
    fx.send.mockClear();
    fx.room = {
      scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: { id: "me", name: "Rico" } }, status: "live", readOnly: false, capabilities: { canArrange: true, canRead: true },
      entries: () => [{ id: "c1", value: { t: "card", text: `Look: ${url}`, lane: "ideas", by: { id: "me", name: "Rico" }, at: 1 } }],
      arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {}, subscribe: () => () => {}, get: () => undefined, close: vi.fn(), patch: vi.fn(async () => {}), batch: vi.fn(async () => {}), update,
    };
    root = document.body.appendChild(document.createElement("div"));
    await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  });
  afterEach(async () => { await act(() => render(null, root)); root.remove(); });

  it("opens the address from the card, without selecting the card", async () => {
    await vi.waitFor(() => expect(root.querySelector(".card-link")).not.toBeNull());
    const link = root.querySelector<HTMLAnchorElement>(".card-link") as HTMLAnchorElement;
    expect(link.textContent).toBe("example.com › plans › summer trip");
    expect(link.title).toBe(url);
    await act(async () => { link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true })); });
    expect(fx.send).toHaveBeenCalledWith({ intent: "open.url", data: { url } });
    expect(root.querySelector(".card.picked")).toBeNull();
  });

  it("puts the page's name before the address when a link is pasted with it", async () => {
    await vi.waitFor(() => expect(root.querySelector(".lane-add textarea")).not.toBeNull());
    const field = root.querySelector<HTMLTextAreaElement>(".lane-add textarea") as HTMLTextAreaElement;
    const paste = Object.assign(new Event("paste", { bubbles: true, cancelable: true }), { clipboardData: { getData: (t: string) => (t === "text/html" ? `<a href="${url}">Summer trip</a>` : t === "text/plain" ? url : "") } });
    await act(async () => { field.focus(); field.dispatchEvent(paste); });
    expect(paste.defaultPrevented).toBe(true);
    await vi.waitFor(() => expect(field.value).toBe(`Summer trip\n${url}`));
  });
});
