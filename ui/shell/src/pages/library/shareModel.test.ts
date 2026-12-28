// What the Share window reads and asks for (docs/design/builder-share.md): where an app can go, what is shared now, and which call shares it.
import { afterEach, expect, it, vi } from "vitest";
import { api, HostError } from "../../api/client";
import { audience, CHANGED, fileName, keepsRecords, names, readShare, shareApp, sharePlaces, shareStateOf, stopSharing, TOO_OLD, type SharePlace } from "./shareModel";

const ws = (id: string, name: string, role: string, projects: object[] = []) => ({ id: `acc/${id}`, name, role, projects });
const tree = (over: Record<string, unknown> = {}, orgRole = "member") => ({
  local: [{ id: "personal", name: "Personal" }],
  accounts: [{ id: "acc", portalUrl: "https://p.example", user: { id: "me", name: "Ravi", email: "r@x" }, orgs: [{ id: "org_1", name: "Acme", role: orgRole, workspaces: [
    ws("ws_1", "Sales", "member", [{ id: "prj_1", name: "Launch", role: "manager" }]), ws("ws_2", "Design", "admin"), ws("ws_3", "Finance", "viewer")] }] }],
  active: { account: "acc", org: "org_1", workspace: "acc/ws_1", ...over },
}) as never;
const place: SharePlace = { key: "k", account: "acc", me: "me", org: "org_1", orgName: "Acme", kind: "workspace", id: "ws_1", workspace: "acc/ws_1", workspaceName: "Sales", name: "Sales", decides: false };
const listing = (id: string, version: string, status: string, at: number, over: object = {}) => ({ id, version, status, scopeKind: "workspace", scopeId: "ws_1", requestedBy: { id: "me" }, requestedAt: at, ...over });
const versions = (...rows: [string, object[]][]) => rows.map(([version, listings]) => ({ version, sha256: `sha-${version}`, listings }));
afterEach(() => { vi.restoreAllMocks(); });

it("offers the open workspace first, says where the person decides, and leaves out where they only read", () => {
  expect(sharePlaces(tree()).map((p) => [p.name, p.kind, p.decides])).toEqual([["Sales", "workspace", false], ["Design", "workspace", true]]);
  expect(sharePlaces(tree({ project: "prj_1" })).map((p) => [p.name, p.decides])).toEqual([["Launch", true], ["Sales", false], ["Design", true]]);
  expect(sharePlaces({ local: [{ id: "personal", name: "Personal" }], accounts: [], active: { workspace: "personal" } } as never)).toEqual([]);
  expect(sharePlaces(null)).toEqual([]);
});

it("the listing approved last says who has the app now; other people's and other places' listings are not this person's", () => {
  const s = shareStateOf(versions(
    ["1.0.2", [listing("b", "1.0.2", "approved", 20, { people: [{ id: "u2", name: "Priya" }] }), listing("x", "1.0.2", "approved", 99, { requestedBy: { id: "other" } })]],
    ["1.0.1", [listing("a", "1.0.1", "approved", 10), listing("y", "1.0.1", "approved", 99, { scopeId: "ws_2" })]],
  ), place);
  expect(s.live).toMatchObject({ id: "b", people: [{ id: "u2", name: "Priya" }] });
  expect(s.sent).toEqual({ "1.0.2": "sha-1.0.2", "1.0.1": "sha-1.0.1" });
  expect(shareStateOf(undefined, place)).toEqual({ sent: {}, open: [], live: undefined, waiting: undefined });
});

it("says an admin said no only while nothing was asked since", () => {
  const no = listing("n", "1.0.1", "rejected", 10, { note: "Too many colours" });
  expect(shareStateOf(versions(["1.0.1", [no]]), place).sentBack).toMatchObject({ note: "Too many colours" });
  const again = shareStateOf(versions(["1.0.2", [listing("p", "1.0.2", "pending", 20)]], ["1.0.1", [no]]), place);
  expect(again.sentBack).toBeUndefined();
  expect(again.waiting?.id).toBe("p");
  expect(shareStateOf(versions(["1.0.2", [listing("w", "1.0.2", "withdrawn", 20)]], ["1.0.1", [no]]), place).sentBack?.id).toBe("n");
});

it("an app the Portal has never seen is not shared; another failure is a failure", async () => {
  const portal = vi.spyOn(api, "portal").mockRejectedValueOnce(new HostError(404, { code: "not_found", message: "Package not found." }));
  expect(await readShare("a.b", place)).toEqual({ sent: {}, open: [] });
  portal.mockRejectedValueOnce(new HostError(0, { code: "network_error", message: "Offline" } as never));
  await expect(readShare("a.b", place)).rejects.toThrow("Offline");
});

const pkg = { appId: "a.b", name: "Lunch", version: "1.0.1", base64: "UEs=", sha256: "sha-1.0.1" };
it("sends the package once, and after that only changes who has it", async () => {
  const publish = vi.spyOn(api, "publish").mockResolvedValue({ listing: { status: "approved" } } as never);
  const portal = vi.spyOn(api, "portal").mockImplementation((async (_a: string, _m: string, path: string) => (path === "health" ? { features: ["listing.people"] } : { listing: { status: "pending" } })) as never);
  expect(await shareApp(pkg, place, null, { sent: {}, open: [] })).toBe("shared");
  expect(publish).toHaveBeenCalledWith({ base64: "UEs=", account: "acc", scope: { kind: "workspace", id: "ws_1" } });
  expect(portal).not.toHaveBeenCalled();
  expect(await shareApp(pkg, place, ["u2"], { sent: { "1.0.1": "sha-1.0.1" }, open: [] })).toBe("asked");
  expect(publish).toHaveBeenCalledTimes(1);
  expect(portal).toHaveBeenCalledWith("acc", "POST", "packages/a.b/versions/1.0.1/listings", { scopeKind: "workspace", scopeId: "ws_1", people: ["u2"] });
});

it("never puts another app under a version people already have, and takes back the request a new one replaces", async () => {
  const publish = vi.spyOn(api, "publish").mockResolvedValue({ listing: { status: "pending" } } as never);
  const portal = vi.spyOn(api, "portal").mockResolvedValue({} as never);
  await expect(shareApp(pkg, place, null, { sent: { "1.0.1": "another" }, open: [] })).rejects.toThrow(CHANGED);
  expect(publish).not.toHaveBeenCalled();
  await shareApp({ ...pkg, version: "1.0.2" }, place, null, { sent: {}, open: [], waiting: { id: "old", version: "1.0.1", status: "pending", at: 1, people: null } });
  expect(portal).toHaveBeenCalledWith("acc", "POST", "listings/old/withdraw", {});
});

it("stopping names who else still shares the app", async () => {
  vi.spyOn(api, "portal").mockResolvedValue({ withdrawn: 2, stillSharedBy: [{ name: "Asha" }] } as never);
  expect(await stopSharing("a.b", place, { sent: {}, open: ["l1"] })).toEqual(["Asha"]);
});

it("an older Portal is never given names it would ignore, and sharing still stops there", async () => {
  const publish = vi.spyOn(api, "publish").mockResolvedValue({ listing: { status: "approved" } } as never);
  const portal = vi.spyOn(api, "portal").mockImplementation((async (_a: string, _m: string, path: string) => {
    if (path === "health") return { ok: true };
    if (path.endsWith("/unshare")) throw new HostError(404, { code: "not_found", message: "No such page." });
    return {};
  }) as never);
  await expect(shareApp(pkg, place, ["u2"], { sent: {}, open: [] })).rejects.toThrow(TOO_OLD);
  expect(publish).not.toHaveBeenCalled();
  expect(await stopSharing("a.b", place, { sent: {}, open: ["l1", "l2"] })).toEqual([]);
  expect(portal.mock.calls.filter((c) => c[2].endsWith("/withdraw")).map((c) => c[2])).toEqual(["listings/l1/withdraw", "listings/l2/withdraw"]);
});

it("words", () => {
  const p = (name: string) => ({ id: name, name, email: "" });
  expect([names([p("A")]), names([p("A"), p("B")]), names([p("A"), p("B"), p("C")]), names([p("A"), p("B"), p("C"), p("D")])]).toEqual(["A", "A and B", "A, B and C", "A, B and 2 more"]);
  expect(audience(null, place)).toBe("everyone in Sales");
  expect([fileName("Lunch: who's in?"), fileName("../../etc"), fileName("???"), fileName("चाय")]).toEqual(["Lunch who's in.minipkg", "etc.minipkg", "App.minipkg", "चाय.minipkg"]);
  expect(keepsRecords({ actions: [{ id: "a.b.change-shared.v1" }] })).toBe(true);
  expect(keepsRecords({ actions: [{ id: "a.b.add.v1" }] })).toBe(false);
});
