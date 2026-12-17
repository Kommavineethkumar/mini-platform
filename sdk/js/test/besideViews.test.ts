// @vitest-environment happy-dom
// What sits beside the Agent's view: `mini.ui.besideViews()` sends `beside.list {id}` and resolves with the shell's
// `beside.list.result`, read strictly (CONTRACT § 5). Ids, titles and a host only; anything else, and an older or slow shell, read as none.
import { describe, expect, it } from "vitest";
import { createMini } from "../src/index";
import { BESIDE_VIEWS_MAX, readBesideViews } from "../src/ui";
import { fakeRoot, makeFetch, makeShell, tick } from "./harness";

async function start() {
  const shell = makeShell({});
  const mini = createMini({ bridge: shell.bridge, fetch: makeFetch(() => ({ json: {} })).fetch, root: fakeRoot(), document });
  await mini.ready();
  return { shell, mini };
}
async function asked(shell: ReturnType<typeof makeShell>) {
  for (let i = 0; i < 5 && !shell.fromApp.some((m) => m.type === "beside.list"); i++) await tick();
  return shell.fromApp.filter((m) => m.type === "beside.list");
}

const PAGE = { kind: "page", itemId: "i1", tabId: "t1", title: "Pricing", host: "example.com" };
const NOTE = { kind: "note", itemId: "i2", noteId: "n1", title: "Quarterly plan" };

describe("mini.ui.besideViews", () => {
  it("asks with nothing but an id, and resolves with what the shell lists", async () => {
    const { shell, mini } = await start();
    const p = mini.ui.besideViews();
    const [msg] = await asked(shell);
    expect(msg).toEqual({ mini: 1, type: "beside.list", id: expect.any(String) });
    shell.send({ type: "beside.list.result", re: msg.id, views: [PAGE, NOTE] });
    await expect(p).resolves.toEqual([PAGE, NOTE]);
  });
});

describe("readBesideViews", () => {
  it("keeps well-formed rows, drops the rest and anything extra on a row", () => {
    expect(readBesideViews({ views: [PAGE, { kind: "terminal", itemId: "x" }, { ...NOTE, noteId: "" }, { ...NOTE, text: "words" }, "x", null] })).toEqual([PAGE, NOTE]);
  });
  it("reads anything that is not a list as none", () => {
    for (const r of [undefined, null, "x", {}, { views: "x" }, { views: {} }]) expect(readBesideViews(r)).toEqual([]);
  });
  it("bounds the list and each word", () => {
    const many = Array.from({ length: BESIDE_VIEWS_MAX + 4 }, (_, i) => ({ ...NOTE, itemId: `i${i}`, noteId: `n${i}`, title: "t".repeat(500) }));
    const out = readBesideViews({ views: many });
    expect(out).toHaveLength(BESIDE_VIEWS_MAX);
    expect(out[0]).toMatchObject({ title: "t".repeat(120) });
  });
  it("drops a second row for the same note or tab", () => {
    expect(readBesideViews({ views: [NOTE, { ...NOTE, itemId: "i9" }, PAGE, { ...PAGE, itemId: "i8" }] })).toEqual([NOTE, PAGE]);
  });
});
