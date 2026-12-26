// `builder.draft.create.v1`: a draft from a sentence, or from a name and blocks. It is the draft "Draft with Agent" makes, it is
// kept where Builder opens on it, the answer says what was understood, and nothing but the app's own storage is touched.
import { describe, expect, it } from "vitest";
import { checkManifest } from "@mini/sdk/vite";
import type { WorkerCtx } from "@mini/sdk/worker";
import manifest from "../manifest.json";
import { DRAFT_CREATE, MAX_BLOCKS, MAX_BLOCK_TEXT, MAX_NAME, MAX_SENTENCE, PAGE_BLOCKS, askedArrival, draftFromRequest, sentencePrefill } from "../src/core/draftCreate";
import { draftOf } from "../src/core/blueprints";
import { revive } from "../src/core/edit";
import { Store, addDraft, type KvLike } from "../src/core/persist";
import { applyPlan, planFromPrompt } from "../src/core/scaffold";
import { validateDraft } from "../src/core/validate";
import { BLOCKS } from "../src/core/visual";
import worker from "../src/worker";
import { PROJECTS_KEY, projectKey, projectRows } from "../src/widgets";

const SENTENCE = "A focus timer that logs my sessions and tells me when one ends";

function fake(initial: Record<string, unknown> = {}) {
  const store = new Map(Object.entries(initial));
  const calls: string[] = [];
  const kv: KvLike = {
    get: async (key) => (store.has(key) ? structuredClone(store.get(key)) : null),
    set: async (key, value) => { store.set(key, structuredClone(value)); },
  };
  const ctx = {
    actor: { kind: "agent" }, context: { workspace: "local:ws_1" }, settings: {}, log: () => {},
    invoke: async (id: string) => { calls.push(`invoke:${id}`); throw new Error("the action may not call another action"); },
    async cap(capability: string, op: string, args: { key: string; value?: unknown }) {
      calls.push(`${capability}.${op}`);
      if (capability !== "storage.kv") throw new Error(`capability ${capability} was not declared`);
      if (op === "get") return { value: await kv.get(args.key) };
      if (op === "set") { await kv.set(args.key, args.value); return {}; }
      throw new Error(`the action may not ${op}`);
    },
  } as unknown as WorkerCtx;
  return { ctx, store, calls, kv };
}

const code = (run: () => unknown) => { try { run(); } catch (e) { return (e as { code?: string }).code; } return "no error"; };

describe("the manifest's action", () => {
  const action = manifest.actions.find((a) => a.id === DRAFT_CREATE);

  it("is declared as a worker action that changes only this workspace", () => {
    expect(checkManifest(manifest)).toEqual([]);
    expect(action?.handler).toBe("worker");
    expect(action?.sideEffect).toBe("local");
  });

  it("states the limits and block kinds the code keeps to", () => {
    if (!action) throw new Error("expected the action in the manifest");
    const props = action.input.properties;
    expect(props.sentence?.maxLength).toBe(MAX_SENTENCE);
    expect(props.name?.maxLength).toBe(MAX_NAME);
    expect(props.blocks?.maxItems).toBe(MAX_BLOCKS);
    expect(props.blocks?.items.properties.kind.enum).toEqual([...PAGE_BLOCKS]);
    expect(props.blocks?.items.properties.text.maxLength).toBe(MAX_BLOCK_TEXT);
    for (const k of PAGE_BLOCKS) expect(BLOCKS).toContain(k);
  });

  it("answers with the fields the output schema requires", () => {
    const out = draftFromRequest({ sentence: SENTENCE }, "p1").output;
    const schema = action?.output as { required: string[]; properties: Record<string, unknown> };
    expect(Object.keys(out).sort()).toEqual(Object.keys(schema.properties).sort());
    for (const k of schema.required) expect(out).toHaveProperty(k);
  });

  it("asks for no permission that installs, runs or publishes anything", () => {
    // The action can reach only what the manifest grants. None of it installs an app or publishes one (DECISIONS D31).
    expect(JSON.stringify(manifest.actions.map((a) => a.id))).not.toMatch(/install|publish|approve/);
  });
});

describe("a draft from a request", () => {
  it("makes the draft Draft with Agent makes from the same sentence", () => {
    const { draft, output } = draftFromRequest({ sentence: SENTENCE }, "p1");
    expect({ ...draft, projectId: undefined, asked: undefined }).toEqual({ ...applyPlan(planFromPrompt(SENTENCE), { publisherId: "", publisherName: "" }), projectId: undefined, asked: undefined });
    expect(draft.projectId).toBe("p1");
    expect(output.draftId).toBe("p1");
    expect(output.name).toBe(draft.name);
  });

  it("keeps the words as they were given, for Start to offer", () => {
    const brief = "An equipment log for our office.\n- what, who has it, due back\n\n\n\nMini should be able to ask what is late.";
    const { draft } = draftFromRequest({ sentence: brief }, "p1");
    expect(draft.asked).toBe(brief.replace("\n\n\n\n", "\n\n"));
    expect(askedArrival(revive(JSON.parse(JSON.stringify(draft)), "tracker"))).toEqual({ id: "asked-p1", from: "agent", title: draft.name, prefill: draft.asked, project: "p1" });
  });

  it("offers nothing for a page laid out with blocks, a plain draft or an app already built", () => {
    const { draft } = draftFromRequest({ sentence: SENTENCE, blocks: [{ kind: "Hero" }] }, "p1");
    expect(draft.asked).toBeUndefined();
    expect(askedArrival(draft)).toBeNull();
    expect(askedArrival(draftOf("tracker"))).toBeNull();
    const asked = draftFromRequest({ sentence: SENTENCE }, "p1").draft;
    expect(askedArrival({ ...asked, app: { html: "<p></p>" } as never })).toBeNull();
  });

  it("says which words made what", () => {
    const { output } = draftFromRequest({ sentence: SENTENCE }, "p1");
    expect(output.understood.length).toBeGreaterThan(0);
    for (const u of output.understood) {
      expect(SENTENCE).toContain(u.words);
      expect(u.made.length).toBeGreaterThan(0);
    }
  });

  it("says what it could not make, with the reason", () => {
    const { output } = draftFromRequest({ sentence: "A notes app that writes my notes with an AI model and emails them to my team" }, "p1");
    expect(output.notMade.length).toBeGreaterThan(0);
    for (const n of output.notMade) expect(n.reason.length).toBeGreaterThan(0);
  });

  it("is the same for the same input and id", () => {
    expect(draftFromRequest({ sentence: SENTENCE }, "p1")).toEqual(draftFromRequest({ sentence: SENTENCE }, "p1"));
  });

  it("lays out the page from a name and blocks", () => {
    const { draft, output } = draftFromRequest({ name: "Plant care", blocks: [{ kind: "Hero", text: "Plant care" }, { kind: "List", text: "Fern\nCactus" }, { kind: "Button" }] }, "p2");
    expect(output.name).toBe("Plant care");
    expect(draft.visual?.blocks.map((b) => [b.kind, b.text])).toEqual([["Hero", "Plant care"], ["List", "Fern\nCactus"], ["Button", draft.visual?.blocks[2]?.text]]);
    expect(draft.visual?.blocks[2]?.text.length).toBeGreaterThan(0);
    expect(draft.files.view).toContain("Fern");
    expect(validateDraft(draft).filter((i) => i.severity === "error")).toEqual([]);
  });

  it("lets a name replace the one the sentence would give", () => {
    const { draft } = draftFromRequest({ sentence: SENTENCE, name: "Deep work" }, "p3");
    expect(draft.name).toBe("Deep work");
    expect(validateDraft(draft).filter((i) => i.severity === "error")).toEqual([]);
  });

  it("refuses an input it cannot use, with the contract's code", () => {
    expect(code(() => draftFromRequest({}, "p"))).toBe("invalid_input");
    expect(code(() => draftFromRequest(null, "p"))).toBe("invalid_input");
    expect(code(() => draftFromRequest({ sentence: "   " }, "p"))).toBe("invalid_input");
    expect(code(() => draftFromRequest({ name: "A", blocks: "Hero" }, "p"))).toBe("invalid_input");
    expect(code(() => draftFromRequest({ name: "A", blocks: [{ kind: "Script" }] }, "p"))).toBe("invalid_input");
    expect(code(() => draftFromRequest({ name: "A", blocks: [{ kind: "Handoff" }] }, "p"))).toBe("invalid_input");
    expect(code(() => draftFromRequest({ name: "A", blocks: Array.from({ length: MAX_BLOCKS + 1 }, () => ({ kind: "Card" })) }, "p"))).toBe("invalid_input");
  });

  it("keeps to its limits and carries a block's words into the view only as a string", () => {
    const { draft } = draftFromRequest({ sentence: "x".repeat(5000), name: "n".repeat(500), blocks: [{ kind: "Card", text: "<script>alert(1)</script>".padEnd(5000, "y") }] }, "p");
    expect(draft.name.length).toBeLessThanOrEqual(MAX_NAME);
    const text = draft.visual?.blocks[0]?.text ?? "";
    expect(text.length).toBe(MAX_BLOCK_TEXT);
    // The view draws a block's words as text (`h("p", null, block.text)`); they are in the file once, inside the blocks' JSON.
    expect(draft.files.view.split("<script>alert").length).toBe(2);
    expect(draft.files.view).toContain(JSON.stringify(text));
  });
});

describe("the sentence Builder is opened with", () => {
  it("is the prefill of a suggestion, tidied and kept to the sentence limit", () => {
    expect(sentencePrefill({ prefill: "  A small app\nwith a button ", from: "suggestion", source: "suggestion" })).toBe("A small app with a button");
    expect(sentencePrefill({ prefill: "x".repeat(5000), source: "suggestion" })).toHaveLength(MAX_SENTENCE);
  });

  it("is empty for anything else", () => {
    expect(sentencePrefill(undefined)).toBe("");
    expect(sentencePrefill("A small app")).toBe("");
    expect(sentencePrefill({ prefill: "A small app" })).toBe("");
    expect(sentencePrefill({ prefill: "A small app", source: "shell" })).toBe("");
    expect(sentencePrefill({ prefill: 7, source: "suggestion" })).toBe("");
    expect(sentencePrefill({ app: "dev.mini.notes", appName: "Notes", source: "shell" })).toBe("");
  });
});

describe("the action in the worker", () => {
  it("keeps the draft where Builder opens on it, and touches nothing but the app's storage", async () => {
    const { ctx, store, calls, kv } = fake();
    const out = await worker["builder.draft.create.v1"]({ sentence: SENTENCE }, ctx);
    expect(out.draftId.length).toBeGreaterThan(0);
    expect(new Set(calls)).toEqual(new Set(["storage.kv.get", "storage.kv.set"]));
    expect(projectRows(store.get(PROJECTS_KEY)).map((r) => [r.id, r.name])).toEqual([[out.draftId, out.name]]);
    expect(store.has(projectKey(out.draftId))).toBe(true);
    const opened = await new Store(kv).open();
    expect(opened.name).toBe(out.name);
    expect(opened.projectId).toBe(out.draftId);
  });

  it("adds to the drafts already there and gives each new draft its own id", async () => {
    const { ctx, store } = fake();
    const a = await worker["builder.draft.create.v1"]({ sentence: SENTENCE }, ctx);
    const b = await worker["builder.draft.create.v1"]({ name: "Plant care", blocks: [{ kind: "Hero" }] }, ctx);
    expect(a.draftId).not.toBe(b.draftId);
    expect(projectRows(store.get(PROJECTS_KEY)).map((r) => r.id).sort()).toEqual([a.draftId, b.draftId].sort());
    const widget = await worker["builder.widget.drafts.v1"](undefined, fake(Object.fromEntries(store)).ctx);
    expect(JSON.stringify(widget)).toContain("Plant care");
  });

  it("writes nothing when the input is refused", async () => {
    const { ctx, store, calls } = fake();
    await expect(worker["builder.draft.create.v1"]({}, ctx)).rejects.toMatchObject({ code: "invalid_input" });
    expect(store.size).toBe(0);
    expect(calls).toEqual([]);
  });
});

describe("keeping a draft made outside the studio", () => {
  it("replaces the row of a draft with the same id instead of adding a second", async () => {
    const { kv, store } = fake();
    const { draft } = draftFromRequest({ sentence: SENTENCE }, "same");
    await addDraft(kv, draft, 1);
    await addDraft(kv, { ...draft, name: "Renamed" }, 2);
    expect(projectRows(store.get(PROJECTS_KEY))).toEqual([{ id: "same", name: "Renamed", updatedAt: 2 }]);
  });
});
