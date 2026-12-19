// @vitest-environment happy-dom
// Isolated reminder display and explicitly fake local KV. No Stream companion, real Notes, or Agent host.
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { StreamEntry } from "../src/core/stream/entries";
import { LATER_KEY, type Later } from "../src/core/stream/later";
import type { KvStore } from "../src/core/types";
import { BackForYou, useLater } from "../src/ui/stream/Later";
import type { StreamTools } from "../src/ui/stream/Stream";

function need<T>(value: T | null | undefined, label: string): T {
  if (value === null || value === undefined) throw new Error(`Missing ${label}`);
  return value;
}

it("keeps an unrelated reminder visible when the refused update cannot be read back", async () => {
  const root = document.createElement("div");
  document.body.append(root);
  const now = 180_000;
  const clock = () => now;
  const words = ["Synthetic reminder A", "Synthetic reminder B"];
  const entry = (id: string, body: string): StreamEntry => ({
    id, body, createdAt: 60_000, updatedAt: 60_000, pinned: false, tags: [], links: [],
  });
  const entries = new Map([["a", entry("a", need(words[0], "A"))], ["b", entry("b", need(words[1], "B"))]]);
  const seed: Later[] = [{ noteId: "a", at: 120_000, setAt: 1 }, { noteId: "b", at: 120_000, setAt: 2 }];
  const reads: string[] = [];
  let rejectWrite: ((error: Error) => void) | undefined;
  const network = vi.fn(async () => { throw new Error("Unexpected network from fake reminder display"); });
  const jump = vi.fn(() => { throw new Error("Unexpected navigation from fake reminder display"); });
  const compareExchange = vi.fn(async (_key: string, _before: unknown, _after: unknown) => new Promise<boolean>((_, reject) => { rejectWrite = reject; }));
  const set = vi.fn(async () => { throw new Error("Unexpected fallback write in fake reminder store"); });
  const kv: KvStore = {
    async get<T>(key: string): Promise<T | undefined> {
      if (key !== LATER_KEY) throw new Error(`Unexpected fake reminder key: ${key}`);
      reads.push(key);
      switch (reads.length) {
        case 1: case 2: case 4: return structuredClone(seed) as T;
        case 3: throw new Error("Synthetic reminder read-back unavailable");
        case 5: return undefined; // A successful read confirms that the key is absent now.
        default: throw new Error("Unexpected reminder read or retry");
      }
    },
    compareExchange,
    set,
  };
  const tools: StreamTools = { now, dueNow: now, entries, reach: entries, jump };
  const Harness = ({ tick }: { tick: number }) => <BackForYou api={useLater(kv, true, clock, tick)} tools={tools} clock={clock} />;
  const cards = () => [...root.querySelectorAll(".st-back-text")].map((el) => el.textContent);
  const draw = (tick: number) => act(async () => { render(<Harness tick={tick} />, root); });
  const flush = () => act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });
  vi.stubGlobal("fetch", network);
  try {
    await draw(0);
    await flush();
    expect(cards()).toEqual(words);
    const cardA = need(root.querySelector(".st-back-card"), "first reminder");
    const doneA = need([...cardA.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Mark done"), "Mark done");
    await act(() => doneA.click());
    await flush();
    expect(cards()).toEqual([words[1]]);
    expect(compareExchange).toHaveBeenCalledExactlyOnceWith(LATER_KEY, seed, [seed[1]]);
    expect(reads).toHaveLength(2);

    await act(async () => { need(rejectWrite, "pending fake write")(new Error("Synthetic update refused")); });
    await flush();
    expect(reads).toHaveLength(3);
    const afterUnreadable = cards();

    await draw(1);
    await flush();
    expect(reads).toHaveLength(4);
    expect(cards()).toEqual(words);

    await draw(2);
    await flush();
    expect(reads).toEqual(Array(5).fill(LATER_KEY));
    expect(cards()).toEqual([]);
    expect(root.querySelector(".st-back")).toBeNull();
    expect(compareExchange).toHaveBeenCalledTimes(1);
    expect(set).not.toHaveBeenCalled();
    expect(network).not.toHaveBeenCalled();
    expect(jump).not.toHaveBeenCalled();
    expect(afterUnreadable).toContain(words[1]);
  } finally {
    await act(() => render(null, root));
    root.remove();
    vi.unstubAllGlobals();
  }
});
