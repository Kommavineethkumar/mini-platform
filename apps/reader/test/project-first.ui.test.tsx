// @vitest-environment happy-dom
// Where reading goes on: in a project (Labs: Projects) its PDFs come first, whether their sidebar row is a pin or an open one.
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { parseProjectHere, setProjectHere } from "@mini/kit";
import { Empty } from "../src/App";
import { openRowId } from "../src/openPdfs";

const host = document.body.appendChild(document.createElement("div"));
afterEach(() => { act(() => render(null, host)); setProjectHere(null); });
type Recent = Parameters<typeof Empty>[0]["recent"];
const doc = (path: string) => ({ path, title: path, page: 1, pages: 9, progress: 0.1 }) as Recent[number];
const seen = () => [...host.querySelectorAll("h2, .recent .rt")].map((e) => e.textContent?.trim());

it("lists the project's PDFs first, and one list without a project", () => {
  act(() => render(<Empty recent={[doc("lease.pdf"), doc("map.pdf"), doc("visa.pdf")]} notice="" onPick={vi.fn()} onOpen={vi.fn()} />, host));
  expect(seen()).toEqual(["Continue reading", "lease.pdf", "map.pdf", "visa.pdf"]);
  act(() => setProjectHere(parseProjectHere({ name: "Lisbon", color: "#0a84ff", ids: ["visa.pdf", openRowId("map.pdf")] })));
  expect(seen()).toEqual(["In Lisbon", "map.pdf", "visa.pdf", "Continue reading", "lease.pdf"]);
  act(() => setProjectHere(null));
  expect(seen()).toEqual(["Continue reading", "lease.pdf", "map.pdf", "visa.pdf"]);
});
