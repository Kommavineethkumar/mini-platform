// @vitest-environment happy-dom
// The strip beside a page or a PDF writes into a note that is not the open one (beside/port.ts): one older than the newest the list
// holds is written in too, and what somebody else wrote in it at that moment is kept.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import worker from "../src/worker";
import { LISTED } from "../src/core";
import { asHost, fakeCtx } from "./fake-ctx";

const at = vi.hoisted(() => ({ ctx: undefined as unknown, after: undefined as (() => Promise<unknown>) | undefined }));
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<object>()),
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { id: "beside", params: {}, slot: "pane" }, on: () => () => {}, ui: {},
    typed: () => ({ call: async (action: keyof typeof worker, input: unknown) => {
      const out = structuredClone(await asHost(() => (worker[action] as (i: unknown, c: unknown) => unknown)(input, at.ctx))), after = at.after;
      if (action === "notes.get.v1" && after) { at.after = undefined; await after(); }
      return out;
    } }),
  },
}));
import { api } from "../src/api";
import { setPort, useBesidePort, usePort, type NotesPort } from "../src/beside/port";
import { noteIn } from "../src/noteIn";
import type { NotesRefs } from "../src/ui/types";

const root = document.createElement("div");
afterEach(() => { act(() => render(null, root)); setPort(null); at.after = undefined; });

async function setup() {
  const { ctx, store } = fakeCtx();
  at.ctx = ctx;
  for (let i = 0; i < LISTED + 5; i++) store.set(`note:n_${1000 + i}`, { id: `n_${1000 + i}`, text: `Note ${i}`, pinned: false, createdAt: i, updatedAt: i });
  const ref = <T,>(current: T) => ({ current });
  const refs = { selRef: ref({ kind: "none" }), draftRef: ref(""), readOnlyRef: ref(false), conflictRef: ref(null), deletingRef: ref(null), store: ref(api), workspace: ref("local:ws_1") } as unknown as NotesRefs;
  let port: NotesPort | null = null;
  const View = () => { useBesidePort(refs, { ready: true, home: { room: false, readOnly: false }, openId: null, openNote: async () => true, onInput: () => {} }); port = usePort(); return null; };
  await act(async () => { render(<View />, root); });
  if (!port) throw new Error("no port");
  return { ctx, port: port as NotesPort, text: async (id: string) => (await worker["notes.get.v1"]({ id }, ctx)).note.text };
}

it("writes in a note older than the listed ones", async () => {
  const { port, text } = await setup();
  expect((await api.list()).some((n) => n.id === "n_1000")).toBe(false);
  expect(await port.change("n_1000", (t) => `${t}\n> words`)).toBe(true);
  expect(await text("n_1000")).toBe("Note 0\n> words");
});

it("keeps what was written in it while the words were on their way", async () => {
  const { ctx, port, text } = await setup();
  at.after = async () => worker["notes.update.v1"]({ id: "n_1000", text: "Note 0\ntyped elsewhere" }, ctx);
  await port.change("n_1000", (t) => `${t}\n> words`);
  expect(await text("n_1000")).toBe("Note 0\ntyped elsewhere\n> words");
});

it("tells a note that is gone or in Trash from one that could not be read", async () => {
  const { ctx } = await setup();
  await worker["notes.delete.v1"]({ id: "n_1000" }, ctx);
  expect(await noteIn(api, "n_1000", "local:ws_1")).toBeUndefined();
  expect(await noteIn(api, "n_9", "local:ws_1")).toBeUndefined();
  expect((await noteIn(api, "n_1001", "local:ws_1"))?.text).toBe("Note 1");
  await expect(noteIn(api, "n_1001", "local:ws_2")).rejects.toThrow("Workspace changed");
});
