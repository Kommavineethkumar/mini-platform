// @vitest-environment happy-dom
// PTL-49: the org template editor says what a new member gets (required = installed, suggested = offered) before saving.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { SessionProvider, type Session } from "./session";
import { TemplateEditor } from "./sections/Catalog";
import { templatePreview, templateSummary } from "./templatepreview";
import type { Template } from "./types";

const root = document.createElement("div");
afterEach(() => { render(null, root); root.remove(); });
const nameOf = (id: string) => ({ board: "Team board", focus: "Focus" })[id] ?? id;

describe("template summary", () => {
  it("says what a new member gets and is offered, in one line", () => {
    expect(templateSummary([{ packageId: "board", required: true }, { packageId: "focus", required: false }], nameOf)).toBe("New members get Team board, and are offered Focus.");
    expect(templateSummary([{ packageId: "board", required: true }], nameOf)).toBe("New members get Team board.");
    expect(templateSummary([{ packageId: "focus", required: false }, { packageId: "notes", required: false }, { packageId: "x", required: false }], nameOf)).toBe("New members are offered Focus, notes and x.");
    expect(templateSummary([], nameOf)).toBe("New members get no default apps.");
  });
});

describe("template preview", () => {
  it("says required apps are installed and suggested ones only offered", () => {
    expect(templatePreview([{ packageId: "board", required: true }, { packageId: "focus", required: false }], nameOf)).toEqual([
      { packageId: "board", name: "Team board", required: true, pill: "Required", line: "Installed for them" },
      { packageId: "focus", name: "Focus", required: false, pill: "Offered", line: "Offered, not installed" },
    ]);
    expect(templatePreview([], nameOf)).toEqual([]);
  });
  it("shows the preview in the editor and follows the Required / Suggested choice", async () => {
    const session = { org: { id: "org/one", name: "Org" }, role: "admin", isOperator: false } as Session;
    const existing = { id: "t1", items: [{ packageId: "board", required: true }, { packageId: "focus", required: false }] } as unknown as Template;
    document.body.append(root);
    act(() => render(h(SessionProvider, { session }, h(TemplateEditor, { target: "org", targetName: "Org (everyone)", existing, catalog: [{ id: "board", name: "Team board" }, { id: "focus", name: "Focus" }], onSaved: async () => {} })), root));
    const list = () => root.querySelector('ul[aria-label="A new member gets"]')!;
    expect(root.textContent).toContain("A new member gets");
    expect(list().textContent).toContain("Installed for them");
    expect(list().textContent).toContain("Offered, not installed");
    const required = [...root.querySelectorAll('[aria-label="Focus availability"] *')].find((b) => b.textContent === "Required") as HTMLElement | undefined;
    expect(required).toBeTruthy();
    await act(async () => { required!.click(); });
    expect(list().textContent).not.toContain("Offered, not installed");
  });
  it("shows no preview for an empty template", () => {
    const session = { org: { id: "org/one", name: "Org" }, role: "admin", isOperator: false } as Session;
    document.body.append(root);
    act(() => render(h(SessionProvider, { session }, h(TemplateEditor, { target: "org", targetName: "Org (everyone)", catalog: [], onSaved: async () => {} })), root));
    expect(root.textContent).not.toContain("A new member gets");
  });
});
