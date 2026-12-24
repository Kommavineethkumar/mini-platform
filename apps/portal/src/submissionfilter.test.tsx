// @vitest-environment happy-dom
// BLD-14: the submission list can be narrowed by status, and each status chip says how many there are.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SessionProvider, type Session } from "./session";
import { MyRequests } from "./sections/MyRequests";
import { AGENT_STATUS, SUBMISSION_STATUS, statusChoices, statusPicked } from "./submissionfilter";

const listing = (id: string, status: string) => ({ id, name: `App ${id}`, packageId: id, version: "1.0.0", scopeKind: "org", scopeId: "o", status, requestedBy: "u1", requestedAt: 1_700_000_000_000 });
const rows = [listing("a", "pending"), listing("b", "rejected"), listing("c", "approved"), listing("d", "approved")];
vi.mock("./portal", async (orig) => ({ ...(await orig<typeof import("./portal")>()), orgListings: async () => rows, agentRequests: async () => [], withdrawListing: async () => ({}) }));
const root = document.createElement("div");
afterEach(() => { render(null, root); root.remove(); });

describe("submission status filter", () => {
  it("offers each status that has something, in order, with its count", () => {
    expect(statusChoices(rows.map((r) => r.status), SUBMISSION_STATUS)).toEqual([{ value: "pending", label: "Pending", n: 1 }, { value: "rejected", label: "Sent back", n: 1 }, { value: "approved", label: "Approved", n: 2 }]);
    expect(statusChoices(["paused", "expired"], AGENT_STATUS).map((c) => c.label)).toEqual(["Expired", "Paused"]);
    expect(statusChoices([], AGENT_STATUS)).toEqual([]);
  });
  it("falls back to All when nothing has the picked status any more", () => {
    const choices = statusChoices(rows.map((r) => r.status), SUBMISSION_STATUS);
    expect(statusPicked("approved", choices)).toBe("approved");
    expect(statusPicked("withdrawn", choices)).toBe("");
    expect(statusPicked("pending", choices.slice(0, 1))).toBe("");
  });
  it("shows the chips with counts and narrows the table", async () => {
    const session = { org: { id: "org/one", name: "Org" }, role: "member", isOperator: false, me: { user: { id: "u1" } }, account: "a", nav: { section: "requests", params: {} } } as unknown as Session;
    document.body.append(root);
    act(() => render(h(SessionProvider, { session }, h(MyRequests, {})), root));
    await vi.waitFor(() => expect([...root.querySelectorAll("button")].some((b) => b.textContent === "My submissions")).toBe(true));
    await act(async () => { ([...root.querySelectorAll("button")].find((b) => b.textContent === "My submissions") as HTMLElement).click(); });
    await vi.waitFor(() => expect(root.textContent).toContain("App a"));
    const chips = [...root.querySelectorAll('[aria-label="Status"] button')].map((b) => b.textContent);
    expect(chips).toEqual(["All4", "Pending1", "Sent back1", "Approved2"]);
    await act(async () => { ([...root.querySelectorAll('[aria-label="Status"] button')].find((b) => b.textContent === "Sent back1") as HTMLElement).click(); });
    expect(root.textContent).toContain("App b");
    expect(root.textContent).not.toContain("App a");
  });
  it("filters every request by what came of it, without the fold for closed ones", async () => {
    const session = { org: { id: "org/one", name: "Org", workspaces: [] }, role: "member", isOperator: false, me: { user: { id: "u1" } }, account: "a", nav: { section: "requests", params: {} } } as unknown as Session;
    document.body.append(root);
    act(() => render(h(SessionProvider, { session }, h(MyRequests, {})), root));
    const chips = () => [...root.querySelectorAll<HTMLButtonElement>('[aria-label="Status"] button')];
    await vi.waitFor(() => expect(chips().map((b) => b.textContent)).toEqual(["All4", "Pending1", "Approved2", "Denied1"]));
    expect(root.textContent).toContain("Closed requests");
    await act(async () => { chips()[2]?.click(); });
    const lines = () => [...root.querySelectorAll('[aria-label="My requests"] li')].map((li) => li.textContent);
    expect(lines()).toHaveLength(2);
    expect(lines()[0]).toContain("App c listing");
    expect(root.textContent).not.toContain("Closed requests");
    await act(async () => { chips()[0]?.click(); });
    expect(lines()).toHaveLength(4);
  });
});
