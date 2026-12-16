// @vitest-environment happy-dom
// Customs (moonshots.html#customs; LABS-BUILT.md "Customs"), round sixty-seven: helpers carry the wall's record back. A
// sub-agent runs in its parent's Room, so the walls already held it in, but what it read and where it was stopped stayed in
// its own trace. Now, as each helper ends, its reads join the parent's "It carries" record and line, and its stops at the
// border show as the parent's own chips, with "Ask in <room> instead" and never a bring. Counts and Room names only; it
// changes nothing a run reads; with no Room (the lab off) nothing is recorded.
import { render } from "preact";
import { describe, expect, it } from "vitest";
import { carryingLines, carryingNotice, cleanCarrying, type Carrying } from "../src/core/customs-carried";
import { helperBorderWords, helperCarry, helperStops } from "../src/core/customs-helpers";
import { runTurn } from "../src/core/loop";
import { HALLWAY } from "../src/core/memory";
import type { Step } from "../src/core/types";
import { CustomsCarrying } from "../src/ui/CustomsCarrying";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const ATLAS = { id: "rm_atlas001", name: "Client Atlas" };
const BIRCH = { id: "rm_birch001", name: "Client Birch" };
const inAtlas = { context: { room: ATLAS.id, roomName: ATLAS.name } };
const inBirch = { context: { room: BIRCH.id, roomName: BIRCH.name } };
const NONE = { notes: 0, results: 0, replies: 0, messages: 0 };
const ATLAS_PRICE = "Atlas pricing: 400 seats at 12% off, renewal 1 June";

const atlas = (over: Partial<Carrying> = {}): Carrying => ({ room: ATLAS.id, roomName: ATLAS.name, here: { ...NONE, notes: 1 }, shared: NONE, brought: [], ...over });
const childIn = (room: { id: string; name?: string }, results: number, more: Record<string, unknown> = {}) => ({ carrying: { room: room.id, roomName: room.name, here: NONE, shared: NONE, brought: [], read: { ...NONE, results }, ...more } });

describe("helperCarry (pure)", () => {
  it("folds a helper's reads into the parent's record and leaves the record given as it was", () => {
    const parent = atlas();
    const next = helperCarry(parent, childIn(ATLAS, 3));
    expect(next.helpers).toEqual({ runs: 1, read: { ...NONE, results: 3 } });
    expect(parent.helpers).toBeUndefined();
    const two = helperCarry(next, childIn(ATLAS, 2));
    expect(two.helpers).toEqual({ runs: 2, read: { ...NONE, results: 5 } });
    expect(two.here).toEqual(parent.here);
  });

  it("counts a helper's own helpers too, so the count reaches the top", () => {
    const child = childIn(ATLAS, 1, { helpers: { runs: 2, read: { ...NONE, results: 4 } } });
    expect(helperCarry(atlas(), child).helpers).toEqual({ runs: 3, read: { ...NONE, results: 5 } });
  });

  it("says nothing for a helper in another Room or with no record", () => {
    const parent = atlas();
    expect(helperCarry(parent, childIn(BIRCH, 3))).toBe(parent);
    expect(helperCarry(parent, {})).toBe(parent);
    expect(helperCarry(parent, { carrying: "lots" })).toBe(parent);
    expect(helperCarry(parent, { carrying: { room: 7 } })).toBe(parent);
  });

  it("keeps the record through storage, and drops a broken one", () => {
    const stored = cleanCarrying(JSON.parse(JSON.stringify(helperCarry(atlas(), childIn(ATLAS, 2)))));
    expect(stored?.helpers).toEqual({ runs: 1, read: { ...NONE, results: 2 } });
    expect(cleanCarrying({ ...atlas(), helpers: { runs: 0, read: { results: 9 } } })?.helpers).toBeUndefined();
    expect(cleanCarrying({ ...atlas(), helpers: { runs: 2, read: { results: -1, notes: "x" } } })?.helpers).toEqual({ runs: 2, read: NONE });
    expect(cleanCarrying({ ...atlas(), helpers: "many" })?.helpers).toBeUndefined();
  });
});

describe("helperStops (pure)", () => {
  it("lifts only the stops that never offer a bring, cleaned", () => {
    const steps = [
      { customs: { room: BIRCH.id, roomName: BIRCH.name, itemId: "n_b1", kind: "notes", count: 1 } },
      { customs: { room: BIRCH.id, roomName: BIRCH.name, itemId: "f1a2b3", kind: "files", count: 2 } },
      { customs: { room: BIRCH.id, itemId: "n_mem1" } },
      { customs: { room: BIRCH.id, itemId: "conv_1", kind: "results", count: 1 } },
      { customs: { room: "bad id!", itemId: "x", kind: "notes" } },
      {},
    ];
    expect(helperStops({ steps }).map((s) => s.kind)).toEqual(["notes", "files"]);
    expect(helperStops({})).toEqual([]);
  });

  it("says that a helper reached for it, by count and Room only", () => {
    expect(helperBorderWords({ room: BIRCH.id, roomName: BIRCH.name, itemId: "f1a2b3", kind: "files", count: 2 })).toBe("A helper reached for 2 workspace files kept in Client Birch");
    expect(helperBorderWords({ room: BIRCH.id, itemId: "n_b1", kind: "notes", count: 1 })).toBe("A helper reached for 1 note kept in another room");
  });
});

describe("the words", () => {
  it("the panel has a line for the helpers", () => {
    const c = helperCarry(helperCarry(atlas(), childIn(ATLAS, 3)), childIn(ATLAS, 9));
    expect(carryingLines(c).lines.find((l) => l.kind === "helpers")?.text).toBe("2 helpers read as they worked: 12 tool results, kept in Client Atlas.");
    expect(carryingLines(helperCarry(atlas(), childIn(ATLAS, 0))).lines.find((l) => l.kind === "helpers")?.text).toBe("1 helper worked in Client Atlas and read nothing.");
    const hall: Carrying = { room: HALLWAY, here: NONE, shared: NONE, brought: [], helpers: { runs: 1, read: { ...NONE, results: 1 } } };
    expect(carryingLines(hall).lines.map((l) => l.text)).toEqual(["1 helper read as it worked: 1 tool result, kept in no room."]);
    expect(carryingLines(atlas()).lines.some((l) => l.kind === "helpers")).toBe(false);
  });

  it("the composer's notice leaves the helpers' counts to the run page", () => {
    const c = helperCarry(atlas({ read: { ...NONE, results: 1 } }), childIn(ATLAS, 3));
    expect(carryingLines(c).lines.some((l) => l.kind === "helpers")).toBe(true);
    expect(carryingNotice(c)).toBe("This run is using only Client Atlas and things not in any room.");
    expect(carryingNotice(helperCarry(atlas(), childIn(ATLAS, 0)))).toBe("This run is using only Client Atlas and things not in any room.");
  });

  it("the run page shows the helpers' line and the lifted stop", () => {
    const el = document.createElement("div");
    document.body.append(el);
    try {
      const steps = [{ id: "s1", kind: "model", action: "customs", title: "Kept at the border", status: "ok", startedAt: 1, customs: { room: BIRCH.id, roomName: BIRCH.name, itemId: "n_b1", kind: "notes", count: 1 } }] as unknown as Step[];
      render(<CustomsCarrying run={{ carrying: helperCarry(atlas(), childIn(ATLAS, 2)), steps }} />, el);
      expect(el.textContent).toContain("1 helper read as it worked: 2 tool results, kept in Client Atlas.");
      expect(el.textContent).toContain("Stayed in Client Birch: 1 note. The agent did not see it.");
    } finally {
      render(null, el);
      el.remove();
    }
  });
});

describe("a run that delegates", () => {
  /** Notes with one shared note; a run in Birch writes Birch's price into a new one. */
  function notesPlatform() {
    const notes: { id: string; text: string }[] = [{ id: "n_shared1", text: "Shared: team holidays" }];
    let seq = 0;
    return new FakePlatform({
      actions: [action("notes.create.v1", "local"), action("notes.search.v1", "none"), action("web.fetch.v1", "none", "web")],
      invoke: async (a, input) => {
        const i = (input ?? {}) as { text?: string };
        if (a === "notes.create.v1") {
          const n = { id: `n_new${++seq}`, text: i.text ?? "" };
          notes.push(n);
          return { status: "ok", output: { id: n.id, note: n } };
        }
        if (a === "notes.search.v1") return { status: "ok", output: { notes: notes.map((n) => ({ ...n })) } };
        return { status: "ok", output: { text: "a page" } };
      },
    });
  }
  it("in a Room: the helper's reads and its stop at the border join the parent, and nothing of the other Room reaches either", async () => {
    const p = notesPlatform();
    p.script.push([tool("w1", "notes__create__v1", { text: ATLAS_PRICE.replace("Atlas", "Birch") }), done("tool_use")], [text("Saved."), done()]);
    await runTurn(p, { text: "Save the Birch pricing", options: opts(inBirch) });

    const from = p.requests.length;
    p.script.push(
      [tool("d1", "delegate", { task: "Search my notes for pricing and fetch the Atlas portal" }), done("tool_use")],
      [tool("c1", "notes__search__v1", { query: "pricing" }), tool("c2", "web__fetch__v1", { url: "https://atlas.example" }), done("tool_use")],
      [text("Found the shared note and the page."), done()],
      [text("Done."), done()],
    );
    const r = await runTurn(p, { text: "Compare pricing", options: opts(inAtlas) });
    const child = r.run.steps.find((s) => s.subRunId);
    expect(child).toBeDefined();
    expect(r.run.carrying?.helpers).toEqual({ runs: 1, read: { ...NONE, results: 2 } });
    // The helper's stop is the parent's own chip now, once, saying a helper reached for it.
    const border = r.run.steps.filter((s) => s.customs);
    expect(border).toHaveLength(1);
    expect(border[0]?.customs).toMatchObject({ room: BIRCH.id, roomName: BIRCH.name, kind: "notes", count: 1 });
    expect(border[0]?.summary).toBe("A helper reached for 1 note kept in Client Birch");
    expect(carryingNotice(r.run.carrying as Carrying, r.run.steps.map((s) => s.customs).filter(Boolean), true)).toBe(
      "Kept out: 1 note from Client Birch. The agent did not see it. This run used only Client Atlas and things not in any room.",
    );
    // Nothing of Birch's note reached the helper's model, the parent's, or the record.
    const sent = JSON.stringify(p.requests.slice(from).map((q) => [q.system, q.messages]));
    expect(sent).not.toContain("12% off");
    expect(JSON.stringify(r.run.carrying)).not.toContain("12%");
  });

  it("with no Room (the lab off): nothing is recorded and no chip is added", async () => {
    const p = notesPlatform();
    p.script.push(
      [tool("d1", "delegate", { task: "Fetch the portal" }), done("tool_use")],
      [tool("c1", "web__fetch__v1", { url: "https://x.example" }), done("tool_use")],
      [text("Fetched."), done()],
      [text("Done."), done()],
    );
    const r = await runTurn(p, { text: "Look", options: opts() });
    expect(r.run.steps.some((s) => s.subRunId)).toBe(true);
    expect(r.run.carrying).toBeUndefined();
    expect(r.run.steps.some((s) => s.customs)).toBe(false);
  });
});
