// @vitest-environment happy-dom
// BLD-14: the submission list can be narrowed by status, and each status chip says how many there are.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SessionProvider, type Session } from "./session";
import { MyRequests } from "./sections/MyRequests";
import { filterSubmissions, submissionCounts } from "./submissionfilter";

const listing = (id: string, status: string) => ({ id, name: `App ${id}`, packageId: id, version: "1.0.0", scopeKind: "org", scopeId: "o", status, requestedBy: "u1", requestedAt: 1_700_000_000_000 });
const rows = [listing("a", "pending"), listing("b", "rejected"), listing("c", "approved"), listing("d", "approved")];
vi.mock("./portal", async (orig) => ({ ...(await orig<typeof import("./portal")>()), orgListings: async () => rows, agentRequests: async () => [], withdrawListing: async () => ({}) }));
const root = document.createElement("div");
afterEach(() => { render(null, root); root.remove(); });

describe("submission status filter", () => {
  it("counts and filters by status", () => {
    expect(submissionCounts(rows)).toEqual({ all: 4, pending: 1, rejected: 1, approved: 2 });
    expect(filterSubmissions(rows, "approved").map((r) => r.id)).toEqual(["c", "d"]);
    expect(filterSubmissions(rows, "all")).toHaveLength(4);
  });
  it("shows the chips with counts and narrows the table", async () => {
    const session = { org: { id: "org/one", name: "Org" }, role: "member", isOperator: false, me: { user: { id: "u1" } }, account: "a", nav: { section: "requests", params: {} } } as unknown as Session;
    document.body.append(root);
    act(() => render(h(SessionProvider, { session }, h(MyRequests, {})), root));
    await vi.waitFor(() => expect([...root.querySelectorAll("button")].some((b) => b.textContent === "My submissions")).toBe(true));
    await act(async () => { ([...root.querySelectorAll("button")].find((b) => b.textContent === "My submissions") as HTMLElement).click(); });
    await vi.waitFor(() => expect(root.textContent).toContain("App a"));
    const chips = [...root.querySelectorAll('[aria-label="Status"] button')].map((b) => b.textContent);
    expect(chips).toEqual(["All 4", "Pending 1", "Sent back 1", "Approved 2"]);
    await act(async () => { ([...root.querySelectorAll('[aria-label="Status"] button')].find((b) => b.textContent === "Sent back 1") as HTMLElement).click(); });
    expect(root.textContent).toContain("App b");
    expect(root.textContent).not.toContain("App a");
  });
});
