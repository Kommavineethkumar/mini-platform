// @vitest-environment happy-dom
// PTL-49: the editor distinguishes template settings from recipient eligibility or installation.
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
  it("summarizes configured requirements and suggestions without claiming delivery", () => {
    expect(templateSummary([{ packageId: "board", required: true }, { packageId: "focus", required: false }], nameOf)).toBe("Required: Team board. Suggested: Focus.");
    expect(templateSummary([{ packageId: "board", required: true }], nameOf)).toBe("Required: Team board.");
    expect(templateSummary([{ packageId: "focus", required: false }, { packageId: "notes", required: false }, { packageId: "x", required: false }], nameOf)).toBe("Suggested: Focus, notes and x.");
    expect(templateSummary([], nameOf)).toBe("No default apps configured.");
  });
});

describe("template preview", () => {
  it("labels required and optional apps as template settings", () => {
    expect(templatePreview([{ packageId: "board", required: true }, { packageId: "focus", required: false }], nameOf)).toEqual([
      { packageId: "board", name: "Team board", required: true, pill: "Required", line: "Required by this template" },
      { packageId: "focus", name: "Focus", required: false, pill: "Suggested", line: "Optional in this template" },
    ]);
    expect(templatePreview([], nameOf)).toEqual([]);
  });
  it("shows the preview in the editor and follows the Required / Suggested choice", async () => {
    const session = { org: { id: "org/one", name: "Org" }, role: "admin", isOperator: false } as Session;
    const existing = { id: "t1", items: [{ packageId: "board", required: true }, { packageId: "focus", required: false }] } as unknown as Template;
    document.body.append(root);
    act(() => render(h(SessionProvider, { session }, h(TemplateEditor, { target: "org", targetName: "Org (everyone)", existing, catalog: [{ id: "board", name: "Team board" }, { id: "focus", name: "Focus" }], onSaved: async () => {} })), root));
    const list = () => root.querySelector('ul[aria-label="App settings for new members"]')!;
    expect(root.textContent).toContain("App settings for new members");
    expect(root.textContent).toContain("This preview does not check whether a teammate can receive or install these apps.");
    expect(list().textContent).not.toContain("Installed for them");
    expect(list().textContent).toContain("Required by this template");
    expect(list().textContent).toContain("Optional in this template");
    const required = [...root.querySelectorAll('[aria-label="Focus availability"] *')].find((b) => b.textContent === "Required") as HTMLElement | undefined;
    expect(required).toBeTruthy();
    await act(async () => { required!.click(); });
    expect(list().textContent).not.toContain("Optional in this template");
  });
  it("shows no preview for an empty template", () => {
    const session = { org: { id: "org/one", name: "Org" }, role: "admin", isOperator: false } as Session;
    document.body.append(root);
    act(() => render(h(SessionProvider, { session }, h(TemplateEditor, { target: "org", targetName: "Org (everyone)", catalog: [], onSaved: async () => {} })), root));
    expect(root.textContent).not.toContain("App settings for new members");
  });
});
