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

it("restores an unconfirmed reminder without hiding its sibling when the read-back fails", async () => {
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

    await act(async () => { need(rejectWrite, "pending fake write")(Object.assign(new Error("Synthetic update refused"), { code: "forbidden" })); });
    await flush();
    expect(reads).toHaveLength(3);
    const afterUnreadable = cards();
    const notice = "Couldn't confirm the reminder change.";
    expect(root.querySelector('[role="status"]')?.textContent).toBe(notice);

    await draw(1);
    await flush();
    expect(reads).toHaveLength(4);
    expect(cards()).toEqual(words);
    expect(root.querySelector('[role="status"]')).toBeNull();

    await draw(2);
    await flush();
    expect(reads).toEqual(Array(5).fill(LATER_KEY));
    expect(cards()).toEqual([]);
    expect(root.querySelector(".st-back")).toBeNull();
    expect(compareExchange).toHaveBeenCalledTimes(1);
    expect(set).not.toHaveBeenCalled();
    expect(network).not.toHaveBeenCalled();
    expect(jump).not.toHaveBeenCalled();
    expect(afterUnreadable).toEqual(words);
  } finally {
    await act(() => render(null, root));
    root.remove();
    vi.unstubAllGlobals();
  }
});

it("keeps the confirmed sibling done when a refused reminder cannot be read back", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const now = 180_000;
  const clock = () => now;
  const fixtures = [{ id: "a", text: "Synthetic A" }, { id: "b", text: "Synthetic B" }, { id: "c", text: "Synthetic C" }];
  const seed: Later[] = fixtures.map(({ id }, i) => ({ noteId: id, at: 110_000 + 5_000 * i, setAt: i + 1 }));
  const entries = new Map(fixtures.map(({ id, text }): [string, StreamEntry] => [id, { id, body: text, createdAt: 60_000, updatedAt: 60_000, pinned: false, tags: [], links: [] }]));
  let durable = structuredClone(seed);
  let releaseA: () => void = () => undefined;
  let releaseB: () => void = () => undefined;
  const holdA = new Promise<void>((done) => { releaseA = done; });
  const holdB = new Promise<void>((done) => { releaseB = done; });
  let aRefused = false;
  let bSaved = false;
  let readbackFailures = 0;
  const reads: string[] = [];
  const network = vi.fn(async () => { throw new Error("Unexpected fake reminder network"); });
  const jump = vi.fn(() => { throw new Error("Unexpected fake reminder navigation"); });
  const set = vi.fn(async () => { throw new Error("Unexpected fallback write"); });
  const compareExchange = vi.fn(async (key: string, before: unknown, after: unknown) => {
    expect(key).toBe(LATER_KEY);
    expect(before).toEqual(seed);
    const next = after as Later[];
    const id = need(seed.find((item) => !next.some((row) => row.noteId === item.noteId)), "single intended removal").noteId;
    expect(next).toEqual(seed.filter((item) => item.noteId !== id));
    if (id === "a") {
      await holdA;
      aRefused = true;
      throw Object.assign(new Error("Synthetic A was refused before persistence"), { code: "forbidden" });
    }
    if (id !== "b") throw new Error("Unexpected removal of the untouched fixture");
    await holdB;
    expect(durable).toEqual(before);
    durable = structuredClone(next);
    bSaved = true;
    return true;
  });
  const kv: KvStore = {
    async get<T>(key: string): Promise<T | undefined> {
      if (key !== LATER_KEY) throw new Error("Unexpected fake reminder key");
      reads.push(key);
      if (aRefused && bSaved && readbackFailures === 0) {
        readbackFailures++;
        throw new Error("Synthetic follow-up read unavailable");
      }
      return structuredClone(durable) as T;
    },
    compareExchange,
    set,
  };
  const tools: StreamTools = { now, dueNow: now, entries, reach: entries, jump };
  const Harness = ({ tick }: { tick: number }) => <BackForYou api={useLater(kv, true, clock, tick)} tools={tools} clock={clock} />;
  const draw = (tick: number) => act(() => { render(<Harness tick={tick} />, root); });
  const flush = () => act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });
  const cards = () => [...root.querySelectorAll(".st-back-text")].map((el) => el.textContent);
  const done = (text: string) => {
    const card = need([...root.querySelectorAll(".st-back-card")].find((el) => el.querySelector(".st-back-text")?.textContent === text), text);
    return need([...card.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "Mark done"), "Mark done");
  };
  vi.stubGlobal("fetch", network);
  try {
    await draw(0);
    await flush();
    expect(cards()).toEqual(["Synthetic A", "Synthetic B", "Synthetic C"]);
    await act(() => done("Synthetic A").click());
    await flush();
    expect(cards()).toEqual(["Synthetic B", "Synthetic C"]);
    await act(() => done("Synthetic B").click());
    await flush();
    expect(cards()).toEqual(["Synthetic C"]);
    expect(durable).toEqual(seed);

    await act(() => releaseA());
    await flush();
    expect(compareExchange).toHaveBeenCalledTimes(2);
    await act(() => releaseB());
    await flush();
    expect(readbackFailures).toBe(1);
    expect(reads).toHaveLength(4);
    expect(durable.map((row) => row.noteId)).toEqual(["a", "c"]);
    const afterUnreadable = cards();
    const notice = "Couldn't confirm the reminder change.";
    expect(root.querySelector('[role="status"]')?.textContent).toBe(notice);

    await draw(1);
    await flush();
    expect(reads).toHaveLength(5);
    expect(cards()).toEqual(["Synthetic A", "Synthetic C"]);
    expect(root.querySelector('[role="status"]')).toBeNull();
    expect(compareExchange).toHaveBeenCalledTimes(2);
    expect(set).not.toHaveBeenCalled();
    expect(network).not.toHaveBeenCalled();
    expect(jump).not.toHaveBeenCalled();
    expect(afterUnreadable).toEqual(["Synthetic A", "Synthetic C"]);
  } finally {
    releaseA();
    releaseB();
    await act(() => render(null, root));
    root.remove();
    vi.unstubAllGlobals();
  }
});

it("does not clear a newly rescheduled reminder when an older Mark done was queued in another view", async () => {
  const first = document.body.appendChild(document.createElement("div"));
  const second = document.body.appendChild(document.createElement("div"));
  const now = 180_000;
  const clock = () => now;
  const future = 400_000;
  const entries = new Map(["a", "b"].map((id): [string, StreamEntry] => [id, {
    id, body: `Synthetic ${id}`, createdAt: 60_000, updatedAt: 60_000, pinned: false, tags: [], links: [],
  }]));
  const seed: Later[] = [{ noteId: "a", at: 110_000, setAt: 1 }, { noteId: "b", at: 115_000, setAt: 2 }];
  let durable = structuredClone(seed);
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  let heldA = false;
  const compareExchange = vi.fn(async (key: string, before: unknown, after: unknown) => {
    expect(key).toBe(LATER_KEY);
    const next = after as Later[];
    if (!heldA && !next.some((item) => item.noteId === "a")) {
      heldA = true;
      await held;
    }
    if (JSON.stringify(before) !== JSON.stringify(durable)) return false;
    durable = structuredClone(next);
    return true;
  });
  const set = vi.fn(async () => { throw new Error("Unexpected fallback write"); });
  const kv: KvStore = {
    async get<T>(key: string) {
      expect(key).toBe(LATER_KEY);
      return structuredClone(durable) as T;
    },
    compareExchange, set,
  };
  const tools: StreamTools = { now, dueNow: now, entries, reach: entries, jump: vi.fn() };
  function View({ other = false }: { other?: boolean }) {
    const api = useLater(kv, true, clock, 0);
    return <>
      <BackForYou api={api} tools={tools} clock={clock} />
      {other && <button type="button" onClick={() => void api.set("b", future)}>Reschedule B</button>}
      <output>{api.list.map(({ noteId, at }) => `${noteId}:${at}`).join(",")}</output>
    </>;
  }
  const flush = () => act(async () => { for (let i = 0; i < 15; i++) await Promise.resolve(); });
  const done = (id: string) => {
    const text = `Synthetic ${id}`;
    const card = need([...first.querySelectorAll(".st-back-card")].find((el) => el.querySelector(".st-back-text")?.textContent === text), text);
    return need([...card.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "Mark done"), "Mark done");
  };
  const newer = { noteId: "b", at: future, setAt: now };
  try {
    await act(async () => { render(<View />, first); render(<View other />, second); });
    await flush();
    expect(first.querySelector("output")?.textContent).toBe("a:110000,b:115000");
    await act(() => done("a").click());
    await flush();
    expect(heldA).toBe(true);
    await act(() => done("b").click());
    expect(first.querySelector("output")?.textContent).toBe("");
    expect(compareExchange).toHaveBeenCalledTimes(1);
    await act(() => need([...second.querySelectorAll("button")].find((b) => b.textContent === "Reschedule B"), "reschedule").click());
    await flush();
    expect(durable).toEqual([seed[0], newer]);
    expect(second.querySelector("output")?.textContent).toBe("a:110000,b:400000");

    await act(async () => { release(); await held; });
    await flush();
    expect(durable).toEqual([newer]);
    expect(first.querySelector("output")?.textContent).toBe("b:400000");
    expect(first.querySelector(".st-back")).toBeNull();
    expect(compareExchange.mock.calls.map(([, , after]) => after)).toEqual([[seed[1]], [seed[0], newer], [newer]]);
    expect(set).not.toHaveBeenCalled();
    expect(tools.jump).not.toHaveBeenCalled();
  } finally {
    release();
    await act(() => { render(null, first); render(null, second); });
    first.remove();
    second.remove();
  }
});

it("waits until Stream is back on to read after a refused reminder write", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const now = 180_000;
  const clock = () => now;
  const note: StreamEntry = {
    id: "a", body: "Synthetic reminder", createdAt: 60_000, updatedAt: 60_000, pinned: false, tags: [], links: [],
  };
  const entries = new Map([[note.id, note]]);
  let durable: Later[] = [{ noteId: note.id, at: 110_000, setAt: 1 }];
  let rejectWrite: ((error: Error) => void) | undefined;
  const get = vi.fn(async (key: string) => {
    expect(key).toBe(LATER_KEY);
    return structuredClone(durable);
  });
  const compareExchange = vi.fn(async () => new Promise<boolean>((_, reject) => { rejectWrite = reject; }));
  const set = vi.fn(async () => { throw new Error("Unexpected fallback write"); });
  const kv: KvStore = { get: <T,>(key: string) => get(key) as Promise<T | undefined>, compareExchange, set };
  const tools: StreamTools = { now, dueNow: now, entries, reach: entries, jump: vi.fn() };
  const Harness = ({ on }: { on: boolean }) => {
    const api = useLater(kv, on, clock, 0);
    return on ? <BackForYou api={api} tools={tools} clock={clock} /> : <p>Stream is off</p>;
  };
  const draw = (on: boolean) => act(async () => { render(<Harness on={on} />, root); });
  const flush = () => act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });
  try {
    await draw(true);
    await flush();
    expect(root.querySelector(".st-back-text")?.textContent).toBe("Synthetic reminder");
    const done = need([...root.querySelectorAll("button")].find((button) => button.textContent === "Mark done"), "Mark done");
    await act(() => done.click());
    await flush();
    expect(get).toHaveBeenCalledTimes(2);
    expect(compareExchange).toHaveBeenCalledExactlyOnceWith(LATER_KEY, durable, []);

    await draw(false);
    await act(async () => {
      need(rejectWrite, "deferred fixture write")(Object.assign(new Error("Synthetic refusal"), { code: "forbidden" }));
    });
    await flush();
    expect(root.textContent).toBe("Stream is off");
    const readsWhileOff = get.mock.calls.length;

    // Returning to Stream must read what is there now, not paint the old reminder.
    durable = [];
    await draw(true);
    await flush();
    expect(root.querySelector(".st-back")).toBeNull();
    expect(root.querySelector('[role="status"]')).toBeNull();
    expect(get).toHaveBeenCalledTimes(readsWhileOff + 1);
    expect(compareExchange).toHaveBeenCalledTimes(1);
    expect(set).not.toHaveBeenCalled();
    expect(readsWhileOff).toBe(2);
  } finally {
    rejectWrite?.(new Error("Fixture cleanup"));
    await act(() => render(null, root));
    root.remove();
  }
});
