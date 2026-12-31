// @vitest-environment happy-dom
// The library in Voice's own view, read while the session goes on writing.
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ kv: new Map<string, unknown>(), changed: (_e: { key: string }) => {}, holds: [] as (() => void)[], hold: true }));
vi.mock("@mini/sdk", async (load) => {
  const under = (p: string) => [...h.kv].filter(([k]) => k.startsWith(p)).map(([key, value]) => ({ key, value }));
  return { ...(await load<object>()), mini: {
    context: { workspace: "personal" }, collab: { scope: () => ({ self: { id: "me" } }) },
    on: (name: string, fn: (e: { key: string }) => void) => { if (name === "storage.changed") h.changed = fn; return () => {}; },
    ui: { toastError: () => {} },
    kv: {
      get: async (k: string) => h.kv.get(k), list: async (p: string) => under(p).map((e) => e.key),
      // The words of every recording take long; those of one do not.
      getPrefix: async (p: string) => { if (h.hold && /words:[^:]*:$/.test(p)) await new Promise<void>((ok) => { h.holds.push(ok); }); return under(p); },
      setMany: async () => {}, deleteMany: async () => {},
    },
  } };
});
import { keyOf } from "../src/recordings/model";
import { ownRecordings } from "../src/recordings/owner";
import { type Recordings, useRecordings } from "../src/recordings/useRecordings";
import { mini } from "@mini/sdk";

const wait = (ms = 0) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });

it("a part that arrives while the library is first read leaves no other recording without its words", async () => {
  const who = ownRecordings(mini) ?? "", at = Date.now();
  const put = (id: string, word: string) => {
    h.kv.set(keyOf("info", who, id), { id, at, live: false, cut: false, problem: "", parts: [{ ms: 1000, mime: "audio/webm", size: 1, levels: "z", text: "done" }] });
    h.kv.set(keyOf("words", who, id, 0), { words: [[word, 0, 500]], exact: true });
  };
  put("aaaaaaaa", "Older"); put("bbbbbbbb", "Newer");
  let r: Recordings | undefined;
  const View = () => { r = useRecordings({ status: { state: "down" }, call: async () => undefined } as never); return null; };
  await act(async () => { render(<View />, document.body); });
  h.changed({ key: keyOf("words", who, "bbbbbbbb", 0) });
  await wait(200);
  h.hold = false;
  for (const go of h.holds.reverse()) go();
  await wait(20);
  expect(r?.read).toBe("ready");
  expect([...(r?.transcripts.values() ?? [])].map((t) => t.words.map((w) => w.text).join())).toEqual(["Older", "Newer"]);
});
