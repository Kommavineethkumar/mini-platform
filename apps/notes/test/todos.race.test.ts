import { describe, expect, it } from "vitest";
import { KEY_PREFIX } from "../src/core";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const kept = (id: string, text: string) => ({ id, text, pinned: false, createdAt: 1, updatedAt: 5 });
/** A note that the person writes one more line in between each reading and the writing, `times` times. */
function typedIn(text: string, times: number) {
  const f = fakeCtx(), key = `${KEY_PREFIX}n_a`, cap = f.ctx.cap;
  f.store.set(key, kept("n_a", text));
  f.ctx.cap = (async (capability: string, op: string, args: { checks?: Record<string, unknown> }) => {
    if (op.startsWith("compareExchangeMany") && args.checks?.[key] && times-- > 0) {
      const n = f.store.get(key) as ReturnType<typeof kept>;
      f.store.set(key, { ...n, text: `${n.text}\nTyped ${times}`, updatedAt: n.updatedAt + 1 });
    }
    return cap(capability, op, args);
  }) as typeof cap;
  return { ...f, text: () => (f.store.get(key) as { text: string }).text };
}
const line = { id: "n_a", line: 1, text: "Pay rent" };

describe("a to-do pressed while its note is being written in", () => {
  const text = "List\n- [ ] Pay rent\n- [ ] Call";
  it("is ticked, reworded, added or taken out on what the note says now, and nothing typed is lost", async () => {
    const tick = typedIn(text, 2);
    await worker["notes.todo.set.v1"]({ ...line, done: true }, tick.ctx);
    expect(tick.text()).toBe("List\n- [x] Pay rent\n- [ ] Call\nTyped 1\nTyped 0");
    const reword = typedIn(text, 1);
    await worker["notes.todo.reword.v1"]({ ...line, words: "Pay rent 5 Jan" }, reword.ctx);
    expect(reword.text()).toBe("List\n- [ ] Pay rent 5 Jan\n- [ ] Call\nTyped 0");
    const add = typedIn(text, 1);
    await worker["notes.todo.add.v1"]({ id: "n_a", text: "Milk" }, add.ctx);
    expect(add.text()).toBe("List\n- [ ] Pay rent\n- [ ] Call\n- [ ] Milk\nTyped 0");
    const out = typedIn(text, 1);
    await worker["notes.todo.remove.v1"](line, out.ctx);
    expect(out.text()).toBe("List\n- [ ] Call\nTyped 0");
  });
});

describe("a request the asker can put right", () => {
  const code = async (run: () => unknown) => { try { await run(); return "none"; } catch (e) { return (e as { code?: string }).code ?? "no code"; } };
  it("says so, and does not read as a fault of Notes", async () => {
    const { ctx, store } = fakeCtx();
    store.set(`${KEY_PREFIX}n_a`, kept("n_a", "List\n- [ ] Pay rent"));
    const call = (id: string, input: unknown) => code(() => (worker as unknown as Record<string, (i: unknown, c: unknown) => unknown>)[id]?.(input, ctx));
    expect(await call("notes.todo.set.v1", { ...line, text: "Something else" })).toBe("conflict");
    expect(await call("notes.todo.reword.v1", { ...line, text: "Something else", words: "x" })).toBe("conflict");
    expect(await call("notes.todo.remove.v1", { ...line, text: "Something else" })).toBe("conflict");
    for (const [id, input] of [
      ["notes.todo.set.v1", { ...line, line: -1 }], ["notes.todo.add.v1", { text: "- [ ] " }], ["notes.todo.add.v1", { text: "a".repeat(2001) }],
      ["notes.todos.open.v1", { olderThanDays: -1 }], ["notes.todos.about.v1", { people: [] }], ["notes.unchanged.v1", { olderThanDays: 0 }],
      ["notes.copy.v1", { id: "n_a", todos: "some" }], ["notes.export.v1", { id: "n_a", format: "pdf" }], ["notes.append.undo.v1", { id: "n_a" }],
      ["notes.board.source.v1", { task: "" }], ["notes.backup.v1", { changed: "never" }],
    ] as const) expect([id, await call(id, input)]).toEqual([id, "invalid_input"]);
  });
});
