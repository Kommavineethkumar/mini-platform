// An action's preview hint (CONTRACT § 3 "Action previews"): the shared cases, and the first-party actions that declare one.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PREVIEW_TEMPLATE_MAX, actionPreviewOf, checkActionPreview, fillPreview, type ActionDef, type ActionPreview } from "../src/index";

type CheckCase = { name: string; preview: unknown; input?: unknown; expect: { ok: boolean; keys?: string[] } };
type FillCase = { name: string; template: string; values: Record<string, unknown>; expect: { text: string; complete: boolean } };
const doc = JSON.parse(readFileSync(new URL("../contract/action-preview.cases.json", import.meta.url), "utf8")) as { check: CheckCase[]; fill: FillCase[] };

describe("action preview: the shared check cases", () => {
  it("has the whole table", () => expect(doc.check.length).toBeGreaterThanOrEqual(20));
  for (const c of doc.check) {
    it(c.name, () => {
      const got = checkActionPreview(c.preview, c.input);
      expect(got.ok).toBe(c.expect.ok);
      if (got.ok) expect(got.keys).toEqual(c.expect.keys);
      else expect(got.error.length).toBeGreaterThan(0);
    });
  }
  it("the too-long case is really too long", () => {
    const c = doc.check.find((x) => x.name === "too long")!;
    expect((c.preview as { template: string }).template.length).toBeGreaterThan(PREVIEW_TEMPLATE_MAX);
  });
});

describe("action preview: the shared fill cases", () => {
  for (const c of doc.fill) {
    it(c.name, () => {
      const got = fillPreview({ kind: "text", template: c.template }, c.values);
      expect({ text: got.text, complete: got.complete }).toEqual(c.expect);
    });
  }
  it("keeps the parts apart, so a reader can style what was typed", () => {
    expect(fillPreview({ kind: "text", template: "Runs {cmd} here" }, { cmd: "ls" }).parts).toEqual([{ text: "Runs " }, { key: "cmd", value: "ls" }, { text: " here" }]);
  });
});

describe("action preview: on the catalog type", () => {
  it("an action without preview type-checks and has none", () => {
    const a: ActionDef = { id: "x.y.v1", title: "Y", sideEffect: "none", handler: "worker" };
    expect(actionPreviewOf(a)).toBeNull();
  });
  it("an invalid preview is ignored, not an error", () => {
    expect(actionPreviewOf({ preview: { kind: "text", template: "{nope}" }, input: { type: "object", properties: {} } })).toBeNull();
  });
  it("Notes declares valid previews on append, create, import, meeting, search, update, its three to-do actions and its two undos that change only Notes, and they survive JSON", () => {
    const m = JSON.parse(readFileSync(new URL("../../../apps/notes/manifest.json", import.meta.url), "utf8")) as { actions: ActionDef[] };
    const withPreview = m.actions.filter((a) => a.preview !== undefined);
    expect(withPreview.map((a) => a.id).sort()).toEqual(["notes.append.v1", "notes.create.v1", "notes.import.add.v1", "notes.import.undo.v1", "notes.import.v1", "notes.meeting.start.v1", "notes.restore.v1", "notes.revisions.restore.v1", "notes.search.v1", "notes.todo.add.v1", "notes.todo.reword.v1", "notes.todo.set.v1", "notes.update.v1"]);
    for (const a of withPreview) expect(checkActionPreview(a.preview, a.input)).toMatchObject({ ok: true });
    const create = actionPreviewOf(m.actions.find((a) => a.id === "notes.create.v1")) as ActionPreview;
    expect(fillPreview(create, { text: "Groceries\nmilk, eggs" }).text).toBe("Creates a note titled “Groceries”");
  });
});
