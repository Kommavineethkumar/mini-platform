// @vitest-environment happy-dom
// Where reading goes on: in a project (Labs: Projects) its PDFs come first, whether their sidebar row is a pin or an open one.
import { afterEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { parseProjectHere, setProjectHere } from "@mini/kit";
import { Empty } from "../src/App";
import { openRowId } from "../src/openPdfs";

// The page is drawn without a running Mini, which would tell it when an app is added.
vi.spyOn(mini, "on").mockReturnValue(() => {});
const host = document.body.appendChild(document.createElement("div"));
afterEach(() => { act(() => render(null, host)); setProjectHere(null); });
type Recent = Parameters<typeof Empty>[0]["recent"];
const doc = (path: string) => ({ path, title: path, page: 1, pages: 9, progress: 0.1 }) as Recent[number];
const seen = () => [...host.querySelectorAll("h2, .shelf-title, .recent .rt")].map((e) => e.textContent?.trim());

it("puts the project's PDFs first, on the shelf (shelf.ui.test.tsx), and shows one list without a project", async () => {
  act(() => render(<Empty recent={[doc("lease.pdf"), doc("map.pdf"), doc("visa.pdf")]} notice="" onPick={vi.fn()} onOpen={vi.fn()} />, host));
  expect(seen()).toEqual(["Continue reading", "lease.pdf", "map.pdf", "visa.pdf"]);
  await act(async () => setProjectHere(parseProjectHere({ name: "Lisbon", color: "#0a84ff", ids: ["visa.pdf", openRowId("map.pdf")] })));
  await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
  expect(seen()).toEqual(["In Lisbon", "visa.pdf", "map.pdf", "Continue reading", "lease.pdf"]);
  act(() => setProjectHere(null));
  expect(seen()).toEqual(["Continue reading", "lease.pdf", "map.pdf", "visa.pdf"]);
});
