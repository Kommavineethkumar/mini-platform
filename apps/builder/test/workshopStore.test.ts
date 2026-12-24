// @vitest-environment happy-dom
// Prompt 46: the two homes of the private catalog. Local (kept in storage.kv) and Portal (a fake project listing shared by two profiles).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { patchCapability, toggleCapability } from "../src/core/edit";
import { base64 } from "../src/core/package";
import { indexZip, unzipStored } from "../src/core/zip";
import { WorkshopError, freezeDraft, runOnFixture, sha256Hex, type FrozenDraft } from "../src/core/workshop";
import {
  LocalWorkshopStore,
  PortalWorkshopStore,
  openWorkshop,
  workshopRole,
  type HostRequest,
  type KvLike,
  type WorkshopMe,
} from "../src/core/workshopStore";
import { WORKSHOP_TEMPLATES, draftFromWorkshopTemplate, templateById } from "../src/core/workshopTemplates";

const T = WORKSHOP_TEMPLATES[0]!;
const ASHA: WorkshopMe = { id: "u-asha", name: "Asha", role: "member" };
const BEN: WorkshopMe = { id: "u-ben", name: "Ben", role: "maintainer" };
const DEE: WorkshopMe = { id: "u-dee", name: "Dee", role: "viewer" };
const ROSTER = { [ASHA.id]: ASHA.role, [BEN.id]: BEN.role, [DEE.id]: DEE.role };

async function freeze(author: string, version = "1.0.0", widen = false): Promise<FrozenDraft> {
  let d = draftFromWorkshopTemplate(T, version);
  if (widen) d = patchCapability(toggleCapability(d, "net.fetch", true), "net.fetch", { hosts: ["tickets.example.internal"], reason: "Pull this week's tickets" });
  return freezeDraft(d, author, await runOnFixture(d, T.fixture));
}

const code = async (p: Promise<unknown>) => {
  try { await p; } catch (e) { return e instanceof WorkshopError ? e.code : `other:${String(e)}`; }
  return "no error";
};

const memoryKv = (): KvLike & { data: Map<string, unknown> } => {
  const data = new Map<string, unknown>();
  return { data, get: async (k) => data.get(k), set: async (k, v) => { data.set(k, v); } };
};

// ---------------------------------------------------------------- local

describe("LocalWorkshopStore", () => {
  it("keeps drafts, decisions and the catalog across a reload of the same profile", async () => {
    const kv = memoryKv();
    const open = (me: WorkshopMe) => LocalWorkshopStore.open({ kv, me, roster: ROSTER, names: { [ASHA.id]: "Asha", [BEN.id]: "Ben" } });
    const asha = await open(ASHA);
    const ben = asha.as(BEN);

    const v1 = await asha.submit(await freeze(ASHA.id));
    expect(v1.status).toBe("pending");
    const view = await ben.reviewView(v1.id);
    expect(view.mustAcknowledge).toEqual(["storage.kv", "host.fs"]);
    await ben.decide(v1.id, { decision: "approve", acknowledged: view.mustAcknowledge });

    const v2 = await asha.submit(await freeze(ASHA.id, "2.0.0", true));
    expect(v2.status).toBe("pending");
    const v2view = await ben.reviewView(v2.id);
    expect(v2view.mustAcknowledge).toEqual(["net.fetch"]);
    expect(await code(ben.decide(v2.id, { decision: "approve", acknowledged: [] }))).toBe("acknowledge_required");
    await ben.decide(v2.id, { decision: "reject", reason: "Name the hosts it may reach" });

    expect(kv.data.get("workshop.v1")).toBeTypeOf("string");

    // A new instance over the same storage: nothing is lost, bytes still hash to what was approved.
    const again = await open(ASHA);
    expect((await again.catalog()).map((c) => [c.appId, c.version])).toEqual([[T.appId, "1.0.0"]]);
    const mine = await again.mine();
    expect(mine.map((r) => [r.version, r.status])).toEqual([["1.0.0", "approved"], ["2.0.0", "rejected"]]);
    expect(mine[1]!.reason).toBe("Name the hosts it may reach");
    expect(mine[0]!.decidedBy).toBe("Ben");
    const installed = await again.install(T.appId);
    expect(installed.message.type).toBe("mini.builder.install");
    expect(await sha256Hex(Uint8Array.from(atob(installed.message.base64), (c) => c.charCodeAt(0)))).toBe((await again.catalog())[0]!.sha256);
  });

  it("still forbids approving your own work in a one-person team, and a pending draft survives reload", async () => {
    const kv = memoryKv();
    const solo: WorkshopMe = { id: "me", name: "You", role: workshopRole(undefined, "personal") };
    expect(solo.role).toBe("member");
    const a = await LocalWorkshopStore.open({ kv, me: solo });
    const row = await a.submit(await freeze("me"));
    expect(await code(a.decide(row.id, { decision: "reject", reason: "x" }))).toBe("forbidden");
    const b = await LocalWorkshopStore.open({ kv, me: solo });
    expect((await b.pending()).map((r) => r.id)).toEqual([row.id]);
    await b.withdraw(row.id);
    expect((await b.mine())[0]!.status).toBe("withdrawn");
  });

  it("starts empty when the saved catalog is unreadable", async () => {
    const kv = memoryKv();
    kv.data.set("workshop.v1", "{not json");
    const s = await LocalWorkshopStore.open({ kv, me: ASHA });
    expect(await s.catalog()).toEqual([]);
  });
});

// ---------------------------------------------------------------- portal (a fake project listing)

interface FakeListing {
  id: string; packageId: string; version: string; name: string; status: string; scopeKind: "project"; scopeId: string;
  requestedBy: { id: string; name: string }; requestedAt: number; decidedBy: { id: string; name: string } | null; note: string | null;
  sha256: string; capabilities: unknown;
}

function fakePortal() {
  const versions = new Map<string, { bytes: Uint8Array; sha256: string; manifest: { capabilities: unknown; name: string } }>();
  const listings: FakeListing[] = [];
  const people: Record<string, WorkshopMe> = { [ASHA.id]: ASHA, [BEN.id]: BEN, [DEE.id]: DEE };
  let n = 0;
  let clock = 1_700_000_000_000;
  const hooks = { tamper: false, autoApproveMaintainer: true };
  const err = (status: number, message: string) => Object.assign(new Error(message), { status });

  const request = (userId: string): HostRequest => async (method, path, body) => {
    const me = people[userId]!;
    const maintainer = me.role === "maintainer";
    if (method === "POST" && path === "/api/v1/packages/publish") {
      const b = body as { pkg: string; scope: { kind: string; id: string } };
      if (me.role === "viewer") throw err(403, "Not allowed");
      const bytes = Uint8Array.from(atob(b.pkg), (c) => c.charCodeAt(0));
      const manifest = JSON.parse(unzipStored(bytes)["manifest.json"]!) as { id: string; version: string; name: string; capabilities: unknown };
      const key = `${manifest.id}@${manifest.version}`;
      const sha256 = await sha256Hex(bytes);
      const have = versions.get(key);
      if (have && have.sha256 !== sha256) throw err(409, "That version already exists with different contents");
      versions.set(key, { bytes, sha256, manifest });
      const listing: FakeListing = {
        id: `l${++n}`, packageId: manifest.id, version: manifest.version, name: manifest.name, status: maintainer && hooks.autoApproveMaintainer ? "approved" : "pending",
        scopeKind: "project", scopeId: b.scope.id, requestedBy: { id: me.id, name: me.name }, requestedAt: (clock += 1000), decidedBy: null, note: null,
        sha256, capabilities: manifest.capabilities,
      };
      listings.push(listing);
      return { package: { id: manifest.id }, version: { version: manifest.version }, listing };
    }
    const m = path.match(/^\/api\/v1\/portal\/acct_1\/(.*)$/);
    if (!m) throw err(404, "no route");
    const rest = m[1]!;
    if (method === "GET" && rest.startsWith("listings/pending")) {
      return { listings: maintainer ? listings.filter((l) => l.status === "pending") : [] };
    }
    if (method === "GET" && rest === "orgs/org_1/listings") {
      return { listings: maintainer ? listings : listings.filter((l) => l.requestedBy.id === me.id) };
    }
    if (method === "GET" && rest.startsWith("catalog")) {
      const latest = new Map<string, FakeListing>();
      for (const l of listings.filter((x) => x.status === "approved")) {
        const cur = latest.get(l.packageId);
        if (!cur || cur.version < l.version) latest.set(l.packageId, l);
      }
      return {
        items: [...latest.values()].map((l) => ({
          listingId: l.id, packageId: l.packageId, version: l.version, name: l.name, sha256: l.sha256, manifest: versions.get(`${l.packageId}@${l.version}`)!.manifest,
          publisher: { id: l.requestedBy.id, name: l.decidedBy?.name ?? l.requestedBy.name }, scopeKind: "project", scopeId: l.scopeId, publishedAt: l.requestedAt,
        })),
      };
    }
    const dl = rest.match(/^packages\/([^/]+)\/versions\/([^/]+)\/download$/);
    if (method === "GET" && dl) {
      const v = versions.get(`${decodeURIComponent(dl[1]!)}@${dl[2]}`);
      if (!v) throw err(404, "no such version");
      if (!hooks.tamper) return v.bytes;
      const bad = v.bytes.slice();
      bad[bad.length >> 1] ^= 0xff;
      return bad;
    }
    const act = rest.match(/^listings\/([^/]+)\/(decide|withdraw)$/);
    if (method === "POST" && act) {
      const l = listings.find((x) => x.id === act[1]);
      if (!l) throw err(404, "Listing not found");
      if (act[2] === "withdraw") {
        if (l.requestedBy.id !== me.id) throw err(403, "Only the requester");
        l.status = "withdrawn";
        return { listing: l };
      }
      if (!maintainer) throw err(403, "Needs Approve");
      if (l.status !== "pending") throw err(409, "This listing is already decided");
      const d = body as { decision: "approve" | "reject"; note?: string };
      l.status = d.decision === "approve" ? "approved" : "rejected";
      l.decidedBy = { id: me.id, name: me.name };
      l.note = d.note ?? null;
      return { listing: l };
    }
    throw err(404, "no route");
  };
  return { request, listings, hooks, versions };
}

const CTX = { account: "acct_1", orgId: "org_1", projectId: "prj_1" };
const FIXTURES = (id: string) => templateById(id)?.fixture;
const profile = (portal: ReturnType<typeof fakePortal>, me: WorkshopMe) => new PortalWorkshopStore(portal.request(me.id), CTX, me, { fixtures: FIXTURES });

// Packed by tools/pack-apps.mjs (packDir) with a Vite-built worker and a stored PNG.
const readPackedFixture = () => readFileSync(join(import.meta.dirname, "fixtures/workshop-deflate.zip"));

describe("DEFLATE package extraction", () => {
  it("requires the local header and directory to agree on the compressed size", () => {
    const bytes = readPackedFixture();
    const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    header.setUint32(18, header.getUint32(18, true) - 1, true);
    expect(() => indexZip(bytes)).toThrow(/invalid.*directory/i);
  });

  it.each([
    { field: "size", local: 22, central: 24, value: 1, error: /exceeds its declared size/ },
    { field: "checksum", local: 14, central: 16, value: 0, error: /fails its checksum/ },
  ])("checks the extracted $field against both headers", async ({ local, central, value, error }) => {
    const bytes = readPackedFixture();
    const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const directory = header.getUint32(bytes.length - 6, true);
    header.setUint32(local, value, true);
    header.setUint32(directory + central, value, true);
    await expect(indexZip(bytes).get("manifest.json")!.text()).rejects.toThrow(error);
  });
});

describe("PortalWorkshopStore", () => {
  it("reviews, tries out and approves a DEFLATE package from Mini's packer", async () => {
    const bytes = readPackedFixture();
    const sha256 = await sha256Hex(bytes);
    const packageId = "com.example.workshop-fixture";
    const version = "1.0.0";
    const name = "Workshop fixture";
    const id = "packed";
    const capabilities = [{ id: "storage.kv", reason: "Read the fixture data." }];
    const fixture = {
      name: "Read packed worker fixture",
      kv: { example: "from fixture data" },
      steps: [{ action: "fixture.read.v1", input: { key: "example" } }],
    };
    const portal = fakePortal();
    portal.versions.set(`${packageId}@${version}`, { bytes, sha256, manifest: { name, capabilities } });
    portal.listings.push({
      id, packageId, version, name, status: "pending", sha256, capabilities,
      scopeKind: "project", scopeId: CTX.projectId, requestedBy: ASHA, requestedAt: 1,
      decidedBy: null, note: null,
    });
    const ben = new PortalWorkshopStore(portal.request(BEN.id), CTX, BEN, { fixtures: () => fixture });
    const view = await ben.reviewView(id);
    expect(view).toMatchObject({
      sha256,
      totalBytes: bytes.length,
      contents: [
        { path: "manifest.json", bytes: 624 },
        { path: "ui/pixel.png", bytes: 67 },
        { path: "worker.js", bytes: 149 },
      ],
      mustAcknowledge: ["storage.kv"],
      fixtureRun: { passed: true, steps: [{ output: "from fixture data" }] },
    });
    const api = await profile(portal, ASHA).tryOut(id, fixture);
    expect(await api.run("fixture.read.v1", { key: "example" })).toBe("from fixture data");
    expect(await code(ben.decide(id, { decision: "approve", acknowledged: [] }))).toBe("acknowledge_required");
    expect((await ben.decide(id, { decision: "approve", acknowledged: view.mustAcknowledge })).status).toBe("approved");
  });

  it("v1 approved with acknowledgements, v2 widens a permission and is rejected with a reason; a reload shows the same", async () => {
    const portal = fakePortal();
    const asha = profile(portal, ASHA);
    const ben = profile(portal, BEN);

    const v1 = await asha.submit(await freeze(ASHA.id));
    expect(v1).toMatchObject({ status: "pending", version: "1.0.0", author: ASHA.id, authorName: "Asha" });
    expect((await ben.pending()).map((r) => r.id)).toEqual([v1.id]);

    const view = await ben.reviewView(v1.id);
    expect(view.approvedVersion).toBeNull();
    expect(view.capabilities.map((c) => [c.id, c.change])).toEqual([["storage.kv", "new"], ["host.fs", "new"]]);
    expect(view.contents.map((f) => f.path)).toContain("manifest.json");
    expect(view.fixtureRun.passed).toBe(true);
    expect(await code(ben.decide(v1.id, { decision: "approve", acknowledged: ["storage.kv"] }))).toBe("acknowledge_required");
    expect(portal.listings[0]!.status).toBe("pending");
    await ben.decide(v1.id, { decision: "approve", acknowledged: view.mustAcknowledge });

    expect((await asha.catalog()).map((c) => [c.appId, c.version])).toEqual([[T.appId, "1.0.0"]]);

    // v2: same version is refused up front; a widened permission needs a named acknowledgement.
    expect(await code(asha.submit(await freeze(ASHA.id)))).toBe("version_not_newer");
    const v2 = await asha.submit(await freeze(ASHA.id, "2.0.0", true));
    expect(await code(asha.submit(await freeze(ASHA.id, "2.1.0", true)))).toBe("already_pending");
    const v2view = await ben.reviewView(v2.id);
    expect(v2view.approvedVersion).toBe("1.0.0");
    expect(v2view.mustAcknowledge).toEqual(["net.fetch"]);
    expect(await code(ben.decide(v2.id, { decision: "approve", acknowledged: [] }))).toBe("acknowledge_required");
    expect(await code(ben.decide(v2.id, { decision: "reject", reason: "  " }))).toBe("reason_required");
    await ben.decide(v2.id, { decision: "reject", reason: "Name the hosts it may reach" });

    // The author sees why; the catalog is still v1.
    const mine = await asha.mine();
    expect(mine.map((r) => [r.version, r.status])).toEqual([["1.0.0", "approved"], ["2.0.0", "rejected"]]);
    expect(mine[1]!.reason).toBe("Name the hosts it may reach");
    expect((await asha.catalog())[0]!.version).toBe("1.5.0");

    // Reload = brand new store instances over the same portal.
    const asha2 = profile(portal, ASHA);
    const ben2 = profile(portal, BEN);
    expect((await asha2.mine()).map((r) => [r.version, r.status, r.reason])).toEqual([["1.0.0", "approved", undefined], ["2.0.0", "rejected", "Name the hosts it may reach"]]);
    expect((await ben2.catalog()).map((c) => c.version)).toEqual(["1.0.0"]);
    expect(await ben2.pending()).toEqual([]);

    // Install hands back the approved bytes, hash-checked.
    const inst = await asha2.install(T.appId);
    expect(inst.version).toBe("1.5.0");
    expect(inst.message.base64).toBe(base64(portal.versions.get(`${T.appId}@1.0.0`)!.bytes));
  });

  it("a maintainer cannot approve their own submission (when the portal let it through as pending)", async () => {
    const portal = fakePortal();
    portal.hooks.autoApproveMaintainer = false;
    const ben = profile(portal, BEN);
    const row = await ben.submit(await freeze(BEN.id));
    expect(row.status).toBe("pending");
    const view = await ben.reviewView(row.id);
    expect(await code(ben.decide(row.id, { decision: "approve", acknowledged: view.mustAcknowledge }))).toBe("self_review");
    expect(await code(ben.decide(row.id, { decision: "reject", reason: "no" }))).toBe("self_review");
    expect(portal.listings[0]!.status).toBe("pending");
  });

  it("refuses bytes that do not match the hash the portal lists", async () => {
    const portal = fakePortal();
    const asha = profile(portal, ASHA);
    const ben = profile(portal, BEN);
    const row = await asha.submit(await freeze(ASHA.id));
    portal.hooks.tamper = true;
    const view = ben.decide(row.id, { decision: "approve", acknowledged: ["storage.kv", "host.fs"] });
    expect(await code(view)).toBe("tampered");
    expect(await code(ben.reviewView(row.id))).toBe("tampered");
    expect(await code(asha.tryOut(row.id))).toBe("tampered");
    expect(portal.listings[0]!.status).toBe("pending");

    portal.hooks.tamper = false;
    await ben.decide(row.id, { decision: "approve", acknowledged: ["storage.kv", "host.fs"] });
    portal.hooks.tamper = true;
    expect(await code(asha.install(T.appId))).toBe("tampered");
  });

  it("lets a teammate try a pending draft in the sandbox without installing anything", async () => {
    const portal = fakePortal();
    const asha = profile(portal, ASHA);
    const row = await asha.submit(await freeze(ASHA.id));
    const cy = profile(portal, { id: "u-asha", name: "Asha", role: "member" });
    const api = await cy.tryOut(row.id, T.fixture);
    const out = (await api.run("triage.score.v1", { items: [{ title: "A", impact: 5, effort: 1 }, { title: "B", impact: 1, effort: 1 }] })) as { items?: unknown[] };
    expect(out).toBeTruthy();
    expect(portal.versions.size).toBe(1);
  });

  it("viewers can look but not submit, decide, or install", async () => {
    const portal = fakePortal();
    const asha = profile(portal, ASHA);
    const ben = profile(portal, BEN);
    const dee = profile(portal, DEE);
    const row = await asha.submit(await freeze(ASHA.id));
    await ben.decide(row.id, { decision: "approve", acknowledged: ["storage.kv", "host.fs"] });
    expect((await dee.catalog()).length).toBe(1);
    expect(await code(dee.submit(await freeze(DEE.id, "2.0.0")))).toBe("forbidden");
    expect(await code(dee.decide(row.id, { decision: "reject", reason: "x" }))).toBe("forbidden");
    expect(await code(dee.reviewView(row.id))).toBe("forbidden");
    expect(await code(dee.install(T.appId))).toBe("forbidden");
    expect(await code(asha.decide(row.id, { decision: "reject", reason: "x" }))).toBe("forbidden");
  });

  it("withdraws only your own pending submission, and maps portal failures to plain codes", async () => {
    const portal = fakePortal();
    const asha = profile(portal, ASHA);
    const ben = profile(portal, BEN);
    const row = await asha.submit(await freeze(ASHA.id));
    expect(await code(ben.withdraw(row.id))).toBe("forbidden");
    await asha.withdraw(row.id);
    expect((await asha.mine())[0]!.status).toBe("withdrawn");
    expect(await code(asha.withdraw(row.id))).toBe("not_pending");

    const down = new PortalWorkshopStore(async () => { throw new TypeError("fetch failed"); }, CTX, ASHA);
    expect(await code(down.catalog())).toBe("unreachable");
    const refused = new PortalWorkshopStore(async () => { throw Object.assign(new Error("nope"), { status: 403 }); }, CTX, ASHA);
    expect(await code(refused.catalog())).toBe("forbidden");
  });

  it("is chosen only inside a team project with portal access", async () => {
    const scope = { kind: "project" as const, key: "j:acct_1/org_1/ws/prj_1", account: "acct_1", orgId: "org_1", projectId: "prj_1", role: "approver", self: { id: "u-ben", name: "Ben" } };
    const request: HostRequest = async () => ({ listings: [], items: [] });
    expect((await openWorkshop({ scope, kv: null, request })).kind).toBe("portal");
    expect((await openWorkshop({ scope, kv: null, request: null })).kind).toBe("local");
    expect((await openWorkshop({ scope: { ...scope, kind: "personal" }, kv: null, request })).kind).toBe("local");
    expect((await openWorkshop({ scope: null, kv: null })).me()).toMatchObject({ role: "member" });
    expect(workshopRole("owner")).toBe("maintainer");
    expect(workshopRole("manager")).toBe("maintainer");
    expect(workshopRole("developer")).toBe("member");
    expect(workshopRole("guest")).toBe("viewer");
    expect(workshopRole("viewer")).toBe("viewer");
    expect(workshopRole("surprise")).toBe("viewer");
    expect(workshopRole(undefined)).toBe("viewer");
  });
});
