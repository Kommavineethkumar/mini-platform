// @vitest-environment happy-dom
// PTL-43: a joint run card shows both teams' side of "both approve": who asked, who pays, and where each stands.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { Agreement } from "./sections/JointRuns";
import type { JointRun } from "./jointRun";

vi.mock("./session", () => ({ useSession: () => ({ nameOf: (id: string) => ({ u1: "Priya Nair", u2: "Ines Ferreira" } as Record<string, string>)[id] ?? id }) }));
const root = document.createElement("div");
document.body.append(root);
afterEach(() => render(null, root));

it("lists the requesting and paying teams with their state and who agreed", () => {
  const run = {
    id: "jr1", state: "approved", workOrder: { id: "wo1" }, roles: { requester: true, sponsor: false, producer: false }, funded: true, attempts: [],
    requestingWorkspace: { id: "w1", name: "Platform" }, producingWorkspace: { id: "w3", name: "Data" }, sponsorWorkspace: { id: "w2", name: "Finance Ops" },
    events: [{ kind: "proposed", by: "u1", at: Date.UTC(2026, 11, 2, 9) }, { kind: "approved", by: "u2", at: Date.UTC(2026, 11, 2, 10) }],
  } as JointRun;
  act(() => render(h(Agreement, { r: run }), root));
  const rows = [...root.querySelectorAll("ul[aria-label='Who agreed'] li")].map((li) => li.textContent ?? "");
  expect(rows).toHaveLength(2);
  expect(rows[0]).toContain("Platform · asks for the work");
  expect(rows[0]).toContain("Priya Nair");
  expect(rows[0]).toContain("Proposed");
  expect(rows[1]).toContain("Finance Ops · pays");
  expect(rows[1]).toContain("Ines Ferreira");
  expect(rows[1]).toContain("Approved");
});
