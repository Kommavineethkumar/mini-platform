// @vitest-environment happy-dom
// One project two workspaces take part in, over a pretend portal: offering it, answering an offer, choosing who takes part, stopping, who
// may change what, and an older portal that has none of it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const fx = vi.hoisted(() => ({
  sent: [] as [string, string, unknown][], answers: {} as Record<string, unknown>, fails: {} as Record<string, string>, request: vi.fn(), reloadMe: vi.fn(async () => {}), spaces: [] as unknown[],
}));
vi.mock("./host", async (orig) => ({
  ...(await orig<typeof import("./host")>()), appsAt: async () => [],
  mini: { context: {}, portal: { request: fx.request }, ui: {}, onActive: () => () => {}, kv: { get: async () => undefined, set: async () => {}, delete: async () => {}, list: async () => [], getPrefix: async () => [] } },
}));
vi.mock("./session", async (orig) => ({ ...(await orig<typeof import("./session")>()), useLive: () => {}, useSession: () => ({
  account: "acct", role: "member", isAdmin: false, badges: {}, nav: { section: "projects", params: {} }, me: { user: { id: "me", name: "Asha" }, orgs: [] },
  people: [["me", "Asha", "member"], ["ben", "Ben Ito", "member"], ["gil", "Gil Guest", "guest"]].map(([userId, name, role]) => ({ userId, name, role, email: `${userId}@acme.test`, status: "active" })),
  nameOf: (id: string) => id, go: vi.fn(), reloadMe: fx.reloadMe, org: { id: "acct/org_1", name: "Acme", role: "member", workspaces: fx.spaces },
}) }));
const { ProjectOffers, SharedWith } = await import("./sections/ProjectShares");
const { MembershipEditor } = await import("./sections/Memberships");
const { ConfirmHost, ToastHost } = await import("./kitx");
const { clearPortalGetCache, setAccount } = await import("./portal");
const { PortalError } = await import("./host");
const { canPostUpdate, rollupProjects, placeWords } = await import("./projects");
const { outOfReach, normShare, shareChanges, upTo } = await import("./projectShares");
type Row = ReturnType<typeof rollupProjects>[number];

const root = document.body.appendChild(document.createElement("div"));
const settle = async () => { for (let i = 0; i < 12; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const show = async (what: preact.ComponentChildren) => { await act(async () => { render(<>{what}<ToastHost /><ConfirmHost /></>, root); }); await settle(); };
const words = () => document.body.textContent ?? "";
const button = (label: string) => [...document.querySelectorAll<HTMLElement>("button, [role=menuitem]")].filter((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === label).at(-1);
const press = async (label: string) => { const b = button(label); if (!b) throw new Error(`missing ${label} in ${words()}`); await act(async () => { b.click(); }); await settle(); };
const choose = async (label: string, value: string) => {
  const by = [...document.querySelectorAll("label")].find((l) => l.textContent === label);
  const el = (document.querySelector(`select[aria-label="${label}"]`) ?? document.getElementById(by?.getAttribute("for") ?? "")) as HTMLSelectElement | null;
  if (!el) throw new Error(`missing ${label}`);
  await act(async () => { el.value = value; el.dispatchEvent(new Event("change", { bubbles: true })); });
};
const tick = async (name: string) => { const box = [...document.querySelectorAll<HTMLInputElement>(".add-people-row input")].find((x) => x.closest(".add-people-row")?.textContent?.includes(name)); if (!box) throw new Error(`missing ${name}`); await act(async () => { box.click(); }); };
const row = (over: Partial<Row> = {}) => ({ kind: "project", projectId: "p1", name: "Handover", workspaceId: "ws1", workspaceName: "Design", sharedFrom: null, sharedWith: [], manages: true, ...over }) as Row;
const ana = { id: "ana", name: "Ana Diaz", email: "ana@acme.test", role: "member" };
const taking = { id: "sh1", projectId: "p1", projectName: "Handover", ownerWorkspaceName: "Design", workspaceName: "Support", role: "member", status: "active", createdAt: 1, people: [ana], managesProject: true, choosesPeople: false };

beforeEach(() => {
  setAccount("acct"); clearPortalGetCache();
  Object.assign(fx, { sent: [], answers: {}, fails: {}, spaces: [] });
  fx.request.mockImplementation(async (_a: string, method: string, path: string, body: unknown) => {
    const why = fx.fails[`${method} ${path}`];
    if (why) throw new PortalError("conflict", why, 409);
    if (method !== "GET") { fx.sent.push([method, path, body]); return {}; }
    if (!(path in fx.answers)) throw new PortalError("not_found", "No such endpoint.", 404);
    return fx.answers[path];
  });
});
afterEach(() => { act(() => render(null, root)); vi.clearAllMocks(); });

it("offers a project to a person, with what the other side will and will not see", async () => {
  fx.answers["/projects/p1/shares"] = { shares: [], canOffer: true };
  await show(<SharedWith row={row()} onChanged={async () => {}} />);
  await press("Share…");
  expect(words()).toContain("Nothing else in Design shows.");
  // Nobody is offered their own project, and a guest looks after no workspace.
  const people = [...document.querySelectorAll("option")].map((o) => o.textContent);
  expect(people).toContain("Ben Ito");
  expect(people).not.toContain("Asha");
  expect(people).not.toContain("Gil Guest");
  expect((button("Send offer") as HTMLButtonElement).disabled).toBe(true);
  await choose("Who looks after the other workspace", "ben");
  await choose("What they can do", "viewer");
  await press("Send offer");
  expect(fx.sent).toEqual([["POST", "/projects/p1/shares", { userId: "ben", role: "viewer", note: "" }]]);
  expect(words()).toContain("Offered to Ben Ito");
});

it("keeps the dialog and says why when an offer is refused", async () => {
  fx.answers["/projects/p1/shares"] = { shares: [], canOffer: true };
  fx.fails["POST /projects/p1/shares"] = "Ben Ito already has this offer.";
  await show(<SharedWith row={row()} onChanged={async () => {}} />);
  await press("Share…");
  await choose("Who looks after the other workspace", "ben");
  await press("Send offer");
  expect(document.querySelector(".mini-dialog")?.textContent).toContain("Ben Ito already has this offer.");
});

it("says nothing about sharing on an older portal, and to somebody who can do nothing with it", async () => {
  await show(<><SharedWith row={row()} onChanged={async () => {}} /><ProjectOffers all /></>);
  expect(root.querySelector("section, .portal-list")).toBeNull();
  clearPortalGetCache();
  fx.answers["/projects/p1/shares"] = { shares: [], canOffer: false };
  await show(<SharedWith key="2" row={row()} onChanged={async () => {}} />);
  expect(words()).not.toContain("Other workspaces");
});

it("answers an offer with a workspace and the people from it, up to what was offered", async () => {
  fx.answers["/orgs/org_1/project-shares"] = { offers: [{ id: "sh1", projectName: "Handover", ownerWorkspaceName: "Design", offeredBy: { id: "ben", name: "Ben Ito" }, role: "member", note: "Shall we?", createdAt: 1, workspaces: [{ id: "ws2", name: "Support" }, { id: "ws3", name: "Sales" }] }], takingPart: [] };
  fx.answers["/workspaces/ws2/project-share-people"] = { people: [{ id: "me", name: "Asha", email: "me@acme.test" }] };
  fx.answers["/workspaces/ws3/project-share-people"] = { people: [{ id: "me", name: "Asha", email: "me@acme.test" }, { id: "ana", name: "Ana Diaz", email: "ana@acme.test" }] };
  await show(<ProjectOffers />);
  expect(words()).toContain("Ben Ito offers you Handover");
  expect(words()).toContain("Shall we?");
  await press("Take part…");
  await choose("Workspace", "ws3"); await settle();
  await tick("Ana Diaz");
  await choose("What Ana Diaz can do", "viewer");
  await press("Take part with 2 people");
  expect(fx.sent).toEqual([["POST", "/project-shares/sh1/accept", { workspaceId: "ws3", people: [{ userId: "me", role: "member" }, { userId: "ana", role: "viewer" }] }]]);
  expect(words()).toContain("Sales takes part in Handover");
  expect(fx.reloadMe).toHaveBeenCalled();
});

it("picks nobody who is not in the workspace, as when an organisation's admin says yes for one", async () => {
  fx.answers["/orgs/org_1/project-shares"] = { offers: [{ id: "sh1", projectName: "Handover", ownerWorkspaceName: "Design", offeredBy: { id: "ben", name: "Ben Ito" }, role: "member", note: "", createdAt: 1, workspaces: [{ id: "ws2", name: "Support" }] }], takingPart: [] };
  fx.answers["/workspaces/ws2/project-share-people"] = { people: [ana] };
  await show(<ProjectOffers />);
  await press("Take part…");
  expect((button("Take part") as HTMLButtonElement).disabled).toBe(true);
  await tick("Ana Diaz");
  await press("Take part with 1 person");
  expect(fx.sent).toEqual([["POST", "/project-shares/sh1/accept", { workspaceId: "ws2", people: [{ userId: "ana", role: "member" }] }]]);
});

it("says no after asking, and offers no way in to somebody without a workspace to take part with", async () => {
  fx.answers["/orgs/org_1/project-shares"] = { offers: [{ id: "sh1", projectName: "Handover", ownerWorkspaceName: "Design", offeredBy: { id: "ben", name: "Ben Ito" }, role: "viewer", note: "", createdAt: 1, workspaces: [] }] };
  await show(<ProjectOffers />);
  expect(button("Take part…")).toBeUndefined();
  expect(words()).toContain("You need to look after a workspace to take part.");
  await press("No, thanks");
  expect(fx.sent).toEqual([]);
  await press("Say no");
  expect(fx.sent).toEqual([["POST", "/project-shares/sh1/decline", undefined]]);
});

it("lets the owning side change the level and stop, but not pick the other side's people", async () => {
  fx.answers["/projects/p1/shares"] = { shares: [taking], canOffer: true };
  await show(<SharedWith row={row()} onChanged={async () => {}} />);
  expect(words()).toContain("Can edit · 1 person");
  await press("More for Support");
  expect(button("Choose people…")).toBeUndefined();
  await press("Let them view only");
  await press("More for Support"); await press("Stop sharing");
  expect(words()).toContain("1 person from Support can no longer open Handover.");
  await press("Stop sharing");
  expect(fx.sent).toEqual([["PATCH", "/project-shares/sh1", { role: "viewer" }], ["DELETE", "/project-shares/sh1", undefined]]);
});

it("lets the side taking part choose its people, sending only what changed", async () => {
  fx.answers["/projects/p1/shares"] = { shares: [{ ...taking, managesProject: false, choosesPeople: true, workspaceId: "ws2" }], canOffer: false };
  fx.answers["/workspaces/ws2/project-share-people"] = { people: [{ id: "me", name: "Asha", email: "me@acme.test" }, ana] };
  await show(<SharedWith row={row({ manages: false, sharedFrom: "Design" })} onChanged={async () => {}} />);
  await press("More for Support");
  expect(button("Let them view only")).toBeUndefined();
  expect(button("Stop taking part")).toBeDefined();
  await press("Choose people…");
  expect((button("Save people") as HTMLButtonElement).disabled).toBe(true);
  await tick("Asha"); await tick("Ana Diaz");
  await press("Save people");
  expect(fx.sent).toEqual([["PUT", "/project-shares/sh1/people/me", { role: "member" }], ["DELETE", "/project-shares/sh1/people/ana", undefined]]);
});

it("shows who came with another workspace, with nothing to change about them", async () => {
  fx.answers["/projects/p1/members"] = { members: [{ userId: "ana", name: "Ana Diaz", email: "ana@acme.test", role: "member", fromWorkspace: "Support" }, { userId: "ben", name: "Ben Ito", email: "ben@acme.test", role: "member" }] };
  await show(<MembershipEditor kind="project" id="p1" editable />);
  expect(words()).toContain("From Support");
  expect(button("Remove Ana Diaz")).toBeUndefined();
  expect(button("Remove Ben Ito")).toBeDefined();
  expect(document.querySelector('select[aria-label="Ana Diaz\'s role"]')).toBeNull();
});

it("gives a workspace's admin nothing in a project it only takes part in", () => {
  const [theirs, own] = rollupProjects({ tasks: [], meId: "me", today: "2026-12-28", workspaces: [{ id: "ws2", name: "Support", role: "admin", projects: [
    { id: "p1", name: "Handover", role: "viewer", sharedFrom: "Design" }, { id: "p2", name: "Queue", role: "", sharedWith: ["Sales", "Design"] },
  ] }] });
  expect(theirs).toMatchObject({ manages: false, role: "viewer", sharedFrom: "Design" });
  // Somebody the sharing workspace only lets look is told so, and is not offered a check-in that would be refused.
  expect(theirs.roleLabel).toBe("Project viewer");
  expect([canPostUpdate(theirs, "member"), canPostUpdate({ ...theirs, role: "member" }, "member")]).toEqual([false, true]);
  expect(own).toMatchObject({ manages: true });
  expect(placeWords(theirs!)).toBe("Support, shared by Design");
  expect(placeWords(own!)).toBe("Support, shared with Sales and Design");
});

it("works out what to send, and what is out of this person's reach", () => {
  const x = normShare(taking);
  expect(shareChanges(x.people, new Map([["ana", "member"]]))).toEqual({ put: [], out: [] });
  expect(shareChanges(x.people, new Map([["ana", "viewer"]]))).toEqual({ put: [{ userId: "ana", role: "viewer" }], out: [] });
  expect(upTo("viewer").map((o) => o.value)).toEqual(["viewer"]);
  expect(outOfReach([x], [])).toEqual([x]);
  expect(outOfReach([x], [{ id: "acct/ws2", name: "Support", role: "admin", projects: [{ id: "acct/p1", name: "Handover", role: "member" }] }])).toEqual([]);
  // An answer it cannot read is the least anybody could have.
  expect(normShare({ id: "x", role: "owner" })).toMatchObject({ role: "viewer", status: "offered", managesProject: false, choosesPeople: false });
});
