// @vitest-environment happy-dom
// PTL-23: a project or workspace this person lost is listed as "Removed", says they lost access, and who removed them and when.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it } from "vitest";
import { NoticeCard } from "./sections/AccessNotices";
import type { AccessNotice } from "./types";

const root = document.createElement("div");
afterEach(() => { render(null, root); root.remove(); });
const notice = (scopeKind: string) => ({ id: "n1", scopeKind, scopeName: "Harbor", message: "Priya Nair removed you from Harbor.", removedBy: { name: "Priya Nair", email: "p@x.test" }, at: 1_700_000_000_000 }) as unknown as AccessNotice;

it("lists a lost project as Removed with who removed you", () => {
  document.body.append(root);
  act(() => render(h(NoticeCard, { n: notice("project") }), root));
  expect(root.textContent).toContain("Harbor");
  expect(root.textContent).toContain("Removed");
  expect(root.textContent).toContain("Project · You lost access");
  expect(root.textContent).toContain("Removed by Priya Nair");
});
it("says Workspace for a lost workspace", () => {
  document.body.append(root);
  act(() => render(h(NoticeCard, { n: notice("workspace") }), root));
  expect(root.textContent).toContain("Workspace · You lost access");
});
