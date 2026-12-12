// @vitest-environment happy-dom
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createServer, request as httpRequest } from "node:http";
import { guardedHostFixture } from "../../../tools/e2e/guarded-host-fixture";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { setAccount } from "./portal";
import { IdentityGroupsSection } from "./sections/IdentityGroups";
import { ConfirmHost } from "./kitx";
import { PortalError } from "./host";

function need<T>(v: T | null | undefined, what: string): T {
	if (v == null) throw new Error(`missing ${what}`);
	return v;
}

const fx = vi.hoisted(() => ({
  request: vi.fn(), org: "", account: "test-operator", workspace: "fixture-workspace",
  kv: new Map<string, unknown>(), savedKey: "", device: undefined as undefined | {
    get<T>(key: string, workspace?: string): Promise<T | undefined>;
    compareExchange(key: string, before: unknown, next: unknown, workspace?: string): Promise<boolean>;
  },
}));
vi.mock("./session", () => ({ useSession: () => ({ account: fx.account, org: { id: fx.org, name: "Acme" }, me: { user: { id: "fixture-operator" } } }) }));
vi.mock("@mini/sdk", async orig => ({
  ...(await orig<object>()), mini: {
    portal: { request: fx.request }, get context() { return { workspace: fx.workspace }; },
    kv: {
      get: async (key: string, workspace: string) => fx.device ? fx.device.get(key, workspace) : fx.kv.get(key),
      compareExchange: async (key: string, before: unknown, next: unknown, workspace: string) => {
        if (next !== undefined) fx.savedKey = key;
        if (fx.device) return fx.device.compareExchange(key, before, next, workspace);
        if (JSON.stringify(fx.kv.get(key)) !== JSON.stringify(before)) return false;
        if (next === undefined) fx.kv.delete(key); else fx.kv.set(key, next);
        return true;
      },
    },
  },
}));
const root = document.createElement("div");
afterEach(() => { render(null, root); setAccount(""); root.remove(); fx.request.mockReset(); fx.account = "test-operator"; fx.workspace = "fixture-workspace"; fx.kv.clear(); fx.savedKey = ""; fx.device = undefined; });
const button = (name: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === name);
const input = async (v: string) => {
  const field = root.querySelector("textarea");
  if (!field) throw new Error("Provider snapshot input is missing.");
  await act(async () => { field.value = v; field.dispatchEvent(new Event("input", { bubbles: true })); });
};
const clickPreview = async () => {
  await vi.waitFor(() => expect(button("Preview")?.disabled).toBe(false));
  await act(async () => { need(button("Preview"), "button(\"Preview\")").click(); });
};

it.skipIf(!process.env.MINI_P47_PORTAL)("distinguishes missing group data from an explicitly empty group on a local Portal", async () => {
  const url = new URL(process.env.MINI_P47_PORTAL ?? "");
  const token = process.env.MINI_P47_OPERATOR;
  fx.org = process.env.MINI_P47_ORG ?? "";
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port || !token || !fx.org) throw new Error("Expected disposable Portal.");
  setAccount("test-operator");
  document.body.append(root);
  const base = `/orgs/${fx.org}`;
  const calls: string[] = [];
  fx.request.mockImplementation(async (account: string, method: string, path: string, body?: unknown) => {
    expect(account).toBe("test-operator");
    expect([`GET ${base}/workspaces`, `GET ${base}/idp/mappings`, `POST ${base}/idp/preview`]).toContain(`${method} ${path}`);
    calls.push(`${method} ${path}`);
    return await new Promise((resolve, reject) => {
      const req = httpRequest(`${url.origin}/portal/v1${path}`, {
        method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      }, res => {
        let raw = "";
        res.setEncoding("utf8");
        res.on("data", part => { raw += part; });
        res.on("end", () => {
          try {
            const value = JSON.parse(raw);
            if ((res.statusCode ?? 500) >= 400) reject({ ...value.error, status: res.statusCode });
            else resolve(value);
          } catch (error) { reject(error); }
        });
      });
      req.setTimeout(2500, () => req.destroy(new Error("Local Portal timed out.")));
      req.on("error", reject);
      req.end(body === undefined ? undefined : JSON.stringify(body));
    });
  });
  await act(async () => render(h(IdentityGroupsSection, { editable: true }), root));
  await vi.waitFor(() => expect(root.querySelector("textarea")).not.toBeNull());

  await input("{}");
  await clickPreview();
  await vi.waitFor(() => expect(root.textContent).toContain("No mapped groups were included in this snapshot."));
  expect(root.querySelector('[aria-label="Groups not checked"]')?.textContent).toContain("eng");
  expect(button("Apply")?.disabled).toBe(true);
  expect(root.textContent).not.toContain("maya@acme.test");

  await input('{"eng": []}');
  expect(root.textContent).not.toContain("No mapped groups were included in this snapshot.");
  await clickPreview();
  await vi.waitFor(() => expect(root.textContent).toContain("maya@acme.test"));
  const loss = root.querySelector('[aria-label="Lose workspace access"]');
  expect(loss?.textContent).toContain("Engineering");
  expect(loss?.textContent).toContain("Left provider group 'eng'");
  expect(loss?.textContent).toContain("Would also leave the organisation");
  expect(button("Apply")?.disabled).toBe(false);
  expect(calls.filter(x => x.startsWith("POST"))).toEqual([`POST ${base}/idp/preview`, `POST ${base}/idp/preview`]);
}, 12000);

const basicPlan = () => ({
  applied: false, gain: [], lose: [], change: [], removeFromOrganization: [], pendingSignIn: [],
  protected: [], protectedNotes: [], skippedGroups: [], removalEffects: null,
});
const mount = async () => {
  fx.org = "org-fixture"; setAccount("test-operator"); document.body.append(root);
  await act(async () => render(h("div", {}, h(IdentityGroupsSection, { editable: true }), h(ConfirmHost, {})), root));
  await vi.waitFor(() => expect(root.querySelector("textarea")).not.toBeNull());
};
const fixtureRead = (route: string) => route.endsWith("/mappings")
  ? { mappings: [{ group: "eng", workspaceId: "w", role: "member" }] }
  : { workspaces: [{ id: "w", name: "Engineering" }] };
const clickApply = async () => {
  await vi.waitFor(() => expect(button("Apply")?.disabled).toBe(false));
  await act(async () => need(button("Apply"), "button(\"Apply\")").click());
};
const confirm = async (label = "Apply") => {
  const action = () => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(x => x.textContent?.trim() === label);
  await vi.waitFor(() => expect(action()?.disabled).toBe(false));
  await act(async () => need(action(), "action()").click());
};

it("keeps previews readable on older Portals without offering an unreviewed apply", async () => {
  fx.request.mockImplementation(async (_account, method, route: string) => {
    if (method === "GET") return fixtureRead(route);
    expect(route).toMatch(/\/preview$/);
    return basicPlan();
  });
  await mount();
  await clickPreview();
  await vi.waitFor(() => expect(root.textContent).toContain("This Portal supports previews only here."));
  expect(root.textContent).toContain("0 gain");
  expect(button("Apply")?.disabled).toBe(true);
  expect(fx.request.mock.calls.filter(([, method]) => method === "POST")).toHaveLength(1);
});

it("refreshes a changed group impact without resending and applies only the next explicit review", async () => {
  const first = "a".repeat(64), next = "b".repeat(64), submitted: Record<string, unknown>[] = [];
  const snapshot = '{"eng":["member-subject"]}';
  let previewed = 0;
  fx.request.mockImplementation(async (account, method, route: string, body: Record<string, unknown>) => {
    expect(account).toBe("test-operator");
    if (method === "GET") return fixtureRead(route);
    if (route.endsWith("/preview")) {
      const binding = ++previewed === 1 ? first : next;
      const role = binding === first ? "member" : "viewer";
      return { ...basicPlan(), reviewBinding: binding, gain: [{
        userId: "person-fixture", email: "member@example.test", group: "eng", workspaceId: "w",
        from: null, to: role, reason: `Gains workspace role ${role}`,
      }] };
    }
    expect(route).toBe("/orgs/org-fixture/idp/apply-reviewed");
    submitted.push(body);
    expect(body.groups).toEqual({ eng: ["member-subject"] });
    if (submitted.length === 1) throw new PortalError("conflict", "Review changed.", 409, { reason: "idp_review_changed" });
    return { ...basicPlan(), applied: true };
  });
  await mount();
  await input(snapshot);
  await clickPreview();
  await vi.waitFor(() => expect(root.textContent).toContain("Gains workspace role member"));
  await clickApply();
  await confirm();
  await vi.waitFor(() => expect(root.textContent).toContain("Review the updated impact. Nothing was applied."));
  expect(root.querySelector("textarea")?.value).toBe(snapshot);
  expect(root.textContent).toContain("Gains workspace role viewer");
  expect([previewed, submitted.length]).toEqual([2, 1]);
  expect(submitted[0]?.reviewBinding).toBe(first);
  await clickApply();
  await confirm();
  await vi.waitFor(() => expect(root.textContent).toContain("Reviewed group changes applied."));
  expect(submitted.map(x => x.reviewBinding)).toEqual([first, next]);
  expect(new Set(submitted.map(x => x.eventId)).size).toBe(2);
});

it.each([
  [new PortalError("not_found", "No such endpoint.", 404), "Nothing was sent through a fallback route."],
  [new PortalError("timeout", "The reply did not arrive.", 504), "The result is not confirmed. Check the saved application."],
] as const)("does not resend a reviewed apply after %s", async (failure, guidance) => {
  const requests: string[] = [];
  fx.request.mockImplementation(async (_account, method, route: string) => {
    if (method === "GET") return fixtureRead(route);
    requests.push(need(route.split("/").at(-1), "route.split(\"/\").at(-1)"));
    if (route.endsWith("/preview")) return { ...basicPlan(), reviewBinding: "a".repeat(64) };
    throw failure;
  });
  await mount();
  await clickPreview();
  await clickApply();
  await confirm();
  await vi.waitFor(() => expect(root.textContent).toContain(guidance));
  expect(button("Apply")?.disabled).toBe(true);
  expect(requests).toEqual(["preview", "apply-reviewed"]);
  expect(root.querySelector("textarea")?.value).toContain("subject-id");
});

it("closes an obsolete confirmation without applying after the account changes", async () => {
  fx.request.mockImplementation(async (_account, method, route: string) => {
    if (method === "GET") return fixtureRead(route);
    expect(route).toMatch(/\/preview$/);
    return { ...basicPlan(), reviewBinding: "a".repeat(64) };
  });
  await mount();
  await clickPreview();
  await clickApply();
  setAccount("different-account");
  await confirm();
  expect(fx.request.mock.calls.filter(([, method]) => method === "POST")).toHaveLength(1);
});

it("checks and explicitly closes an expired prepared application without retrying it", async () => {
  const reviewBinding = "a".repeat(64);
  const eventId = `idp_review_${"2".repeat(32)}`;
  const identity = { eventId, reviewBinding, expiresAt: 1 };
  const writes: string[] = [];
  let result = "unknown";
  fx.request.mockImplementation(async (_account, method, path: string, body: unknown) => {
    if (method === "GET" && path.endsWith(eventId)) {
      if (result === "unknown") throw new PortalError("not_found","Not recorded in this Portal.",404);
      return { ...identity, state: "window-elapsed", closedAt: null };
    }
    if (method === "GET") return fixtureRead(path);
    writes.push(need(path.split("/").at(-1), "path.split(\"/\").at(-1)"));
    if (path.endsWith("/preview")) return { ...basicPlan(), reviewBinding, preparedApply: true };
    if (path.endsWith("/prepare-reviewed")) return identity;
    if (path.endsWith("/commit-reviewed")) {
      expect(fx.kv.get(fx.savedKey)).toEqual({ eventId, reviewBinding });
      throw new Error("The prepared commit never arrived");
    }
    if (path.endsWith("/close")) {
      expect(body).toEqual({ reviewBinding });
      return { ...identity, state: "closed", closedAt: 2 };
    }
    throw new Error("No fallbacks permitted");
  });
  await mount();
  await clickPreview();
  await clickApply();
  await confirm();
  await vi.waitFor(() => expect(button("Check saved application")?.disabled).toBe(false));
  await act(async () => need(button("Check saved application"), "button(\"Check saved application\")").click());
  await vi.waitFor(() => expect(root.textContent).toContain("Portal did not confirm the exact saved application."));
  expect(writes).toEqual(["preview","prepare-reviewed","commit-reviewed"]);
  expect(button("Close expired application")).toBeUndefined();
  result = "expired";
  await act(async () => need(button("Check saved application"), "button(\"Check saved application\")").click());
  await vi.waitFor(() => expect(button("Close expired application")?.disabled).toBe(false));
  await act(async () => need(button("Close expired application"), "button(\"Close expired application\")").click());
  expect(writes).toHaveLength(3);
  await confirm("Close application");
  await vi.waitFor(() => expect(root.textContent).toContain("Portal closed this application without applying it."));
  expect(writes).toEqual(["preview","prepare-reviewed","commit-reviewed","close"]);
  expect(fx.kv.has(fx.savedKey)).toBe(false);
  expect(button("Apply")?.disabled).toBe(true);
});

it("does not downgrade a prepared apply after Portal does not confirm preparation", async () => {
  const actions: string[] = [];
  fx.request.mockImplementation(async (_account, method, path: string) => {
    if (method === "GET") return fixtureRead(path);
    actions.push(need(path.split("/").at(-1), "path.split(\"/\").at(-1)"));
    if (path.endsWith("/preview")) return { ...basicPlan(), reviewBinding: "a".repeat(64), preparedApply: true };
    throw new PortalError("timeout", "The preparation reply did not arrive.", 504);
  });
  await mount();
  await clickPreview();
  await clickApply();
  await confirm();
  await vi.waitFor(() => expect(root.textContent).toContain("no application was sent."));
  expect(actions).toEqual(["preview", "prepare-reviewed"]);
  expect(fx.kv.size).toBe(0);
  expect(button("Apply")?.disabled).toBe(true);
});

it.skipIf(!process.env.MINI_P47_HOST)("applies only the explicit review through the installed Portal capability", async () => {
  const { MINI_P47_HOST: binary, MINI_P47_HOST_SHA256: hash, MINI_P47_APP_SHA256: appHash,
    MINI_P47_PORTAL: origin, MINI_P47_ORG: org, MINI_P47_WORKSPACE: workspace } = process.env;
  const url = new URL(origin ?? "");
  if (!binary || createHash("sha256").update(readFileSync(binary)).digest("hex") !== hash ||
    !/^[0-9a-f]{64}$/.test(appHash ?? "") || !org || !workspace ||
    url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port) {
    throw new Error("Expected a pinned Mini package and disposable Portal.");
  }
  const restoreDir = process.env.MINI_P144_RESTORE_DIR;
  let earlier: URL | undefined;
  if (restoreDir && process.env.MINI_P143_RECOVER !== "1")
    throw new Error("Expected a withheld application reply for the restore rehearsal.");
  const appId = "dev.mini.portal";
  const fixture = await guardedHostFixture(binary, appId, (c, m, status, detail) => new PortalError(c, m, status, detail));
  let upstreamPortal = url;
  const restoredStatus: number[] = [];
  const restoredIdpWrites: string[] = [];
  const proxy = restoreDir ? createServer((incoming, outgoing) => {
    const target = upstreamPortal;
    const path = incoming.url ?? "";
    // Only proxy a Portal API path to one of the two fixed loopback fixtures.
    if (!path.startsWith("/portal/v1/")) { outgoing.writeHead(404).end(); return; }
    const statusPath = /\/idp\/prepare-reviewed\/idp_review_[a-f0-9]{32}$/.test(path);
    if (target === earlier && path.includes("/idp/") && incoming.method !== "GET") restoredIdpWrites.push(path);
    const pipe = httpRequest(target.origin + path, {
      method: incoming.method, headers: { ...incoming.headers, host: target.host, connection: "close" },
    }, (response) => {
      if (target === earlier && incoming.method === "GET" && statusPath) restoredStatus.push(response.statusCode ?? 0);
      outgoing.writeHead(response.statusCode ?? 502, response.headers);
      response.pipe(outgoing);
    });
    outgoing.on("close", () => pipe.destroy());
    pipe.on("error", () => { if (!outgoing.headersSent) outgoing.writeHead(502); outgoing.end(); });
    incoming.pipe(pipe);
  }) : undefined;
  try {
    if (proxy) await new Promise<void>((resolve, reject) => {
      proxy.once("error", reject);
      proxy.listen(0, "127.0.0.1", resolve);
    });
    const address = proxy?.address();
    const portalUrl = address && typeof address !== "string" ? `http://127.0.0.1:${address.port}` : url.origin;
    let host = await fixture.open();
    const { id: account } = await host.shell("POST", "/accounts", {
      portalUrl, email: "admin@acme.test", password: "correct horse",
    });
    await host.shell("PUT", "/contexts/active", { account, org, workspace: `${account}/${workspace}` });
    const installed = await host.shell("POST", "/apps/install", {
      source: { kind: "catalog", from: "local", packageId: appId }, trustFirstParty: true,
    });
    if (installed.status === "review") await host.shell("POST", "/apps/install/confirm", {
      reviewId: installed.review.id, grants: installed.review.capabilities
        .filter((x: { id: string; autoGranted: boolean }) => !x.autoGranted && ["storage.kv", "portal.api"].includes(x.id))
        .map((x: { id: string }) => x.id),
    });
    expect(await host.shell("GET", `/apps/${appId}`))
      .toMatchObject({ id: appId, firstParty: true, enabled: true, sha256: appHash });

    if (restoreDir) {
      // Archive a Portal state that already contains the Mini account's actual login session.
      writeFileSync(join(restoreDir,"authenticated"),"ready");
      const ready = join(restoreDir,"restored-ready");
      await vi.waitFor(() => expect(existsSync(ready)).toBe(true),{ timeout: 7000 });
      earlier = new URL(readFileSync(ready,"utf8"));
      if (earlier.protocol !== "http:" || earlier.hostname !== "127.0.0.1" || !earlier.port || earlier.origin === url.origin)
        throw new Error("Expected a separate disposable restored Portal.");
    }
    const base = `/orgs/${org}`;
    const groups = { eng: ["sub-maya"] };
    const writes: string[] = [];
    const recovery = process.env.MINI_P143_RECOVER === "1";
    fx.workspace = `${account}/${workspace}`;
    fx.device = await host.appKv();
    let binding: string | undefined, event: string | undefined, reads = 0;
    let managed = false;
    let wrongEvidence = true;
    fx.request.mockImplementation(async (requestedAccount, method, path, body) => {
      expect(requestedAccount).toBe(account);
      const route = `${method} ${path}`;
      expect([ `GET ${base}/workspaces`, `GET ${base}/idp/mappings`,
        `POST ${base}/idp/preview`, `POST ${base}/idp/prepare-reviewed`, `POST ${base}/idp/commit-reviewed`,
        `POST ${base}/idp/apply-reviewed`, `GET ${base}/idp/apply-reviewed/${event}`,
        `GET ${base}/idp/prepare-reviewed/${event}` ]).toContain(route);
      if (method === "POST") writes.push(path);
      const submitting = path.endsWith("/apply-reviewed") || path.endsWith("/commit-reviewed");
      if (submitting) {
        expect(binding).toMatch(/^[0-9a-f]{64}$/);
        expect(body).toMatchObject({ groups, reviewBinding: binding, eventId: expect.any(String) });
        event = (body as { eventId: string }).eventId;
        expect(await need(fx.device, "fx.device").get(fx.savedKey, fx.workspace)).toEqual({ eventId: event, reviewBinding: binding });
      }
      const result = await host.appRequest<{ reviewBinding?: string; preparedApply?: boolean; eventId?: string }>(method, `/portal/${account}${path}`, body);
      if (path.endsWith("/preview")) { binding = result.reviewBinding; managed = result.preparedApply === true; }
      if (path.endsWith("/prepare-reviewed")) expect(result).toMatchObject({ eventId: expect.stringMatching(/^idp_review_/), reviewBinding: binding });
      if (recovery && submitting) throw new Error("Withheld committed application reply");
      if (method === "GET" && (path.endsWith(`/apply-reviewed/${event}`) || path.endsWith(`/prepare-reviewed/${event}`))) {
        reads++;
        if (wrongEvidence) return { ...result, reviewBinding: "0".repeat(64) };
      }
      return result;
    });
    fx.org = org;
    fx.account = account;
    setAccount(account);
    document.body.append(root);
    await act(async () => render(h("div", {}, h(IdentityGroupsSection, { editable: true }), h(ConfirmHost, {})), root));
    await vi.waitFor(() => expect(root.querySelector("textarea")).not.toBeNull());
    await input(JSON.stringify(groups));
    await clickPreview();
    await vi.waitFor(() => expect(root.querySelector('[aria-label="Gain workspace access"]')?.textContent)
      .toContain("maya@acme.test"));
    expect(root.querySelector('[aria-label="Gain workspace access"]')?.textContent).toContain("Engineering");
    await clickApply();
    expect(writes).toEqual([`${base}/idp/preview`]);
    await confirm();
    if (recovery) {
      await vi.waitFor(() => expect(button("Check saved application")?.disabled).toBe(false));
      await act(async () => render(null, root));
      const pid = host.pid;
      if (earlier) upstreamPortal = earlier;
      host = await fixture.restart();
      expect(host.pid).not.toBe(pid);
      fx.device = await host.appKv();
      expect(await fx.device.get(fx.savedKey, fx.workspace)).toEqual({ eventId: event, reviewBinding: binding });
      await act(async () => render(h("div", {}, h(IdentityGroupsSection, { editable: true }), h(ConfirmHost, {})), root));
      await vi.waitFor(() => expect(button("Check saved application")?.disabled).toBe(false));
      await vi.waitFor(() => expect(button("Apply")?.disabled).toBe(true));
      expect(reads).toBe(0);
      expect(button("Apply")?.disabled).toBe(true);
      if (earlier) {
        expect(restoredStatus).toEqual([]);
        await act(async () => need(button("Check saved application"), "button(\"Check saved application\")").click());
        await vi.waitFor(() => expect(root.textContent).toContain("Portal did not confirm the exact saved application."));
        expect(restoredStatus).toEqual([404]);
        expect(restoredIdpWrites).toEqual([]);
        expect(reads).toBe(0);
        expect(button("Apply")?.disabled).toBe(true);
        expect(button("Close expired application")).toBeUndefined();
        expect(await fx.device.get(fx.savedKey, fx.workspace)).toEqual({ eventId: event, reviewBinding: binding });
        upstreamPortal = url;
      }
      await vi.waitFor(() => expect(button("Check saved application")?.disabled).toBe(false));
      await act(async () => need(button("Check saved application"), "button(\"Check saved application\")").click());
      await vi.waitFor(() => {
        expect(reads).toBe(1);
        expect(root.textContent).toContain("Portal did not confirm the exact saved application.");
        expect(button("Check saved application")?.disabled).toBe(false);
      });
      wrongEvidence = false;
      await act(async () => need(button("Check saved application"), "button(\"Check saved application\")").click());
      await vi.waitFor(() => expect(root.textContent).toContain("Portal recorded the reviewed group application."));
      expect(reads).toBe(2);
      expect(button("Check saved application")).toBeUndefined();
    } else {
      await vi.waitFor(() => expect(root.textContent).toContain("Reviewed group changes applied."));
    }
    expect(writes).toEqual(managed ? [`${base}/idp/preview`, `${base}/idp/prepare-reviewed`, `${base}/idp/commit-reviewed`]
      : [`${base}/idp/preview`, `${base}/idp/apply-reviewed`]);
    if (process.env.MINI_P144_REQUIRE_MANAGED === "1") expect(managed).toBe(true);
    expect(await need(fx.device, "fx.device").get(fx.savedKey, fx.workspace)).toBeUndefined();
  } finally {
    try { await fixture.close(); }
    finally {
      if (proxy?.listening) await new Promise<void>(resolve => {
        proxy.close(() => resolve());
        proxy.closeAllConnections();
      });
    }
  }
}, 20000);

it("removes only the chosen group mapping even if its button is clicked again after rendering", async () => {
  const original = [
    { group: "eng", workspaceId: "w", role: "member" },
    { group: "design", workspaceId: "w", role: "viewer" },
    { group: "support", workspaceId: "w", role: "member" },
  ];
  let mappings = original;
  fx.request.mockImplementation(async (_account, method, route: string, body?: { mappings: typeof original }) => {
    if (method === "PUT" && route.endsWith("/idp/mappings")) {
      mappings = need(body, "saved mappings body").mappings;
      return { mappings };
    }
    expect(method).toBe("GET");
    return route.endsWith("/idp/mappings") ? { mappings } : fixtureRead(route);
  });
  await mount();
  const fields = () => [...root.querySelectorAll<HTMLInputElement>('input[aria-label="Provider group"]')];
  await vi.waitFor(() => expect(fields()).toHaveLength(3));
  const design = need(fields()[1], "Design group");
  const remove = need(design.parentElement?.querySelector("button"), "Remove Design");
  await act(async () => remove.click());
  await act(async () => remove.click());
  expect(fields().map(field => field.value)).toEqual(["eng", "support"]);
  await act(async () => need(button("Save mappings"), "Save mappings").click());
  await vi.waitFor(() => expect(mappings).toEqual([original[0], original[2]]));
  expect(fx.request.mock.calls.filter(([, method]) => method === "PUT")).toHaveLength(1);
});

it("previews the exact snapshot entered immediately before preview", async () => {
  const snapshots: unknown[] = [];
  fx.request.mockImplementation(async (_account, method, route: string, body) => {
    if (method === "GET") return fixtureRead(route);
    expect(route).toMatch(/\/preview$/);
    snapshots.push(body);
    return basicPlan();
  });
  await mount();
  const snapshot = root.querySelector("textarea");
  if (!snapshot) throw new Error("Missing identity snapshot field");
  const preview = need(button("Preview"), "Preview");
  await act(() => {
    snapshot.value = '{"eng":["most-recent-fixture"]}';
    snapshot.dispatchEvent(new Event("input", { bubbles: true }));
    preview.click();
  });
  expect(snapshots).toEqual([{ groups: { eng: ["most-recent-fixture"] } }]);
});
