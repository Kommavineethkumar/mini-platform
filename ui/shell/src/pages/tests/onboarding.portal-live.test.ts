// @vitest-environment happy-dom
// Actual Shell onboarding UI and HTTP to a real headless Mini host and two loopback Portals.
// The opt-in runner sets up disposable identities and disables host provider discovery.
import { request } from "node:http";
import { existsSync, writeFileSync } from "node:fs";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { Context, ContextsTree } from "@mini/types";
import { PROGRESS_KEY } from "../onboarding/logic";
import { OnboardingPage } from "../onboarding";

const backAfterJoin = process.env.MINI_P185_BACK_AFTER_JOIN === "1";

it.skipIf(!process.env.MINI_P85_SHELL_URL)(backAfterJoin
  ? "keeps the active workspace after Back and a committed join reply across two real Portal accounts"
  : "chooses one workspace across two real Portal accounts without moving the prior context first", async () => {
  const base = new URL(process.env.MINI_P85_SHELL_URL ?? "");
  const portal = new URL(process.env.MINI_P85_PORTAL_URL ?? "");
  if ([base, portal].some((u) => u.protocol !== "http:" || u.hostname !== "127.0.0.1")) throw new Error("Not a loopback fixture");
  const token = process.env.MINI_P85_SHELL_TOKEN ?? "";
  const invite = process.env.MINI_P85_INVITE ?? "";
  const pass = process.env.MINI_P85_PASSWORD ?? "";
  const current = JSON.parse(process.env.MINI_P85_PRIOR ?? "{}") as Context;
  const http = (path: string, init?: RequestInit) => new Promise<Response>((resolve, reject) => {
    const u = new URL(path, base);
    if (u.origin !== base.origin || !u.pathname.startsWith("/api/v1/")) throw new Error("Outside disposable host");
    const conn = request(u, {
      method: init?.method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    }, (res) => {
      const chunks: Uint8Array[] = [];
      res.on("data", (data) => chunks.push(data));
      res.on("error", reject);
      res.on("end", () => resolve(new Response(Buffer.concat(chunks), {
        status: res.statusCode ?? 500, headers: { "Content-Type": "application/json" },
      })));
    });
    conn.on("error", reject);
    conn.setTimeout(5000, () => conn.destroy(new Error("Fixture timed out")));
    conn.end(typeof init?.body === "string" ? init.body : undefined);
  });
  const writes: Context[] = [];
  let connects = 0;
  let releaseJoin: () => void = () => {};
  const joinGate = new Promise<void>((resolve) => { releaseJoin = resolve; });
  let heldJoin: Response | undefined;
  let joinSignal: AbortSignal | null | undefined;
  const ruleReads: string[] = [];
  vi.stubGlobal("fetch", ((input: string | URL, init?: RequestInit) => {
    const path = new URL(String(input), base);
    if (/^\/api\/v1\/models\/(detected|providers\/discover)/.test(path.pathname)) throw new Error("Fixture does not discover providers");
    if (path.pathname === "/api/v1/contexts/active" && init?.method === "PUT") writes.push(JSON.parse(String(init.body)) as Context);
    if (path.pathname === "/api/v1/rules") ruleReads.push(path.pathname);
    if (path.pathname === "/api/v1/accounts" && init?.method === "POST") {
      connects++;
      if (backAfterJoin && connects === 1) {
        // Accept the real enrollment in Host and Portal, then delay delivery to Shell.
        joinSignal = init?.signal;
        return http(path.toString(), init).then(async (response) => {
          heldJoin = response;
          await joinGate;
          return response;
        });
      }
    }
    return http(path.toString(), init);
  }) as typeof fetch);
  vi.stubGlobal("WebSocket", class { close() {} });
  const read = async () => await (await http("/api/v1/contexts")).json() as ContextsTree;

  const root = document.createElement("div");
  document.body.appendChild(root);
  const pause = async () => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };
  const button = (name: string, area = "button") => [...root.querySelectorAll<HTMLButtonElement>(area)].find((b) => b.textContent?.trim() === name);
  const click = async (name: string, area?: string) => {
    const b = button(name, area);
    if (!b || b.disabled) throw new Error(`Fixture button unavailable: ${name}`);
    await act(() => { b.click(); });
    await pause();
  };
  const fill = async (name: string, value: string) => {
    const elem = root.querySelector<HTMLInputElement>(`input[name="${name}"]`);
    if (!elem) throw new Error(`Fixture field unavailable: ${name}`);
    await act(() => { elem.value = value; elem.dispatchEvent(new Event("input", { bubbles: true })); });
  };
  const mount = async () => { await act(() => render(h(OnboardingPage, { toast: vi.fn(), navigate: vi.fn(), openApp: vi.fn() }), root)); await pause(); };
  try {
    expect((await read()).active).toEqual(current);
    await mount();
    const orgPath = () => root.querySelector<HTMLButtonElement>('[data-path="org"] [role="radio"]');
    await vi.waitFor(() => expect(orgPath()).not.toBeNull());
    await act(() => { orgPath()!.click(); });
    await act(() => { root.querySelector<HTMLButtonElement>('[data-onb-continue="org"]')!.click(); });
    await click("Continue");
    const linkOnly = process.env.MINI_P85_LINK_ONLY === "1";
    const waitingFile = process.env.MINI_P85_APPROVAL_READY;
    const approvalFile = process.env.MINI_P85_APPROVAL_DONE;
    const firstInviteApproval = process.env.MINI_P85_FIRST_INVITE_APPROVAL === "1";
    const signingIn = !!waitingFile && !!approvalFile && !firstInviteApproval;
    let pendingAccount: string | undefined;
    const portalField = root.querySelector<HTMLInputElement>('input[name="portal"]');
    if (!portalField) throw new Error("Fixture Portal field unavailable.");
    expect(portalField.value).toBe("");
    if (signingIn) {
      await click("Sign in");
      await fill("portal", portal.origin);
    } else {
      await fill("invite", invite);
      if (linkOnly) {
        // The operator shares only the generated link: do not set the address separately.
        expect(portalField.value).toBe(portal.origin);
        expect(root.textContent).toContain("Taken from your invite link.");
      } else {
        await fill("portal", portal.origin);
      }
      await fill("name", "Fixture Member");
    }
    await fill("email", process.env.MINI_P85_EMAIL ?? ""); await fill("password", pass);
    await click(signingIn ? "Sign in" : "Join and register", ".onb-foot button");
    if (backAfterJoin) {
      await vi.waitFor(() => expect(heldJoin).toBeDefined());
      expect(heldJoin!.ok).toBe(true);
      const connected = (await read()).accounts.find((a) => a.portalUrl === portal.origin);
      if (!connected) throw new Error("The real enrollment did not commit before Back.");
      const target = { account: connected.id, org: process.env.MINI_P85_ORG,
        workspace: `${connected.id}/${process.env.MINI_P85_EXPECTED_WORKSPACE}` };
      expect(connected.orgs.flatMap((o) => o.workspaces.map((w) => w.id))).toEqual([target.workspace]);
      const beforeBack = ruleReads.length;
      await click("Back", ".onb-foot button");
      expect(joinSignal?.aborted).toBe(true);
      releaseJoin();
      await pause();
      expect(root.querySelector("h1")?.textContent).toBe("Name your workspace");
      expect(JSON.parse(localStorage.getItem(PROGRESS_KEY) ?? "{}")).toMatchObject({ step: "workspace" });
      expect((await read()).active).toEqual(current);
      expect(writes).toEqual([]);
      expect(ruleReads).toHaveLength(beforeBack);

      await click("Continue", ".onb-foot button");
      await click("Sign in");
      await fill("portal", portal.origin);
      await fill("email", process.env.MINI_P85_EMAIL ?? "");
      await fill("password", pass);
      await click("Sign in", ".onb-foot button");
      await vi.waitFor(() => expect(root.querySelector("h1")?.textContent).toBe("New Team manages a few things"), { timeout: 8000 });
      expect((await read()).active).toEqual(target);
      expect((await read()).accounts.find((a) => a.portalUrl === portal.origin)?.id).toBe(connected.id);
      expect(writes).toEqual([target]);
      expect(connects).toBe(2);
      await vi.waitFor(() => expect(ruleReads.length).toBeGreaterThan(beforeBack));
      return;
    }
    if (waitingFile && approvalFile) {
      const stillWaiting = async () => {
        await vi.waitFor(() => expect(root.querySelector("h1")?.textContent).toBe("Waiting for device approval"));
        expect(root.textContent).toContain("Ask an organisation administrator");
        expect(root.textContent).toContain("Devices → Waiting for approval");
        expect(button("Open workspace")).toBeUndefined();
        const tree = await read();
        expect(tree.active).toEqual(current);
        expect(tree.accounts.find(a => a.portalUrl === portal.origin)?.status).toBe("pending_approval");
        expect(writes).toEqual([]);
      };
      await stillWaiting();
      if (firstInviteApproval) {
        pendingAccount = (await read()).accounts.find(a => a.portalUrl === portal.origin)?.id;
        expect(pendingAccount).toBeTruthy();
        await act(async () => render(null, root));
        await mount();
        await stillWaiting();
        expect((await read()).accounts.find(a => a.portalUrl === portal.origin)?.id).toBe(pendingAccount);
        expect(connects).toBe(1);
      }
      await click("Check Portal again");
      await stillWaiting();
      writeFileSync(waitingFile, "waiting", { flag: "wx" });
      await vi.waitFor(() => expect(existsSync(approvalFile)).toBe(true), { timeout: 8000 });
      await click("Check Portal again");
    }
    await vi.waitFor(() => expect(root.querySelector("h1")?.textContent).toBe("Choose your team workspace"), { timeout: 8000 });
    const tree = await read();
    expect(tree.active).toEqual(current);
    expect(writes).toEqual([]);
    const connected = tree.accounts.find((a) => a.portalUrl === portal.origin);
    if (!connected) throw new Error("Fixture account did not connect");
    if (firstInviteApproval) expect(connected.id).toBe(pendingAccount);
    expect(connected.orgs.flatMap((o) => o.workspaces.map((w) => w.id)).sort()).toEqual(
      [process.env.MINI_P85_OTHER_WORKSPACE, process.env.MINI_P85_EXPECTED_WORKSPACE].map((id) => `${connected.id}/${id}`).sort());
    const choice = root.querySelector("select");
    if (!choice) throw new Error("No workspace chooser");
    expect(button("Open workspace")?.disabled).toBe(true);
    const sameName = process.env.MINI_P85_SAME_NAME === "1";
    if (sameName) {
      expect([...choice.options].map(o => o.text).sort()).toEqual(
        ["Choose a workspace", "New Team · General · new-team/design", "New Team · General · new-team/delivery"].sort());
      expect((await read()).active).toEqual(current);
      expect(writes).toEqual([]);
    }
    const delivery = [...choice.options].find((o) => o.text === (sameName
      ? "New Team · General · new-team/delivery" : "New Team · Delivery"));
    if (!delivery) throw new Error("No Delivery workspace in chooser");
    await act(() => { choice.value = delivery.value; choice.dispatchEvent(new Event("change", { bubbles: true })); });
    let expectedWorkspace = process.env.MINI_P85_EXPECTED_WORKSPACE;
    const choiceReady = process.env.MINI_P85_CHOICE_READY, choiceChanged = process.env.MINI_P85_CHOICE_CHANGED;
    if (choiceReady && choiceChanged) {
      writeFileSync(choiceReady, "selected", { flag: "wx" });
      await vi.waitFor(() => expect(existsSync(choiceChanged)).toBe(true), { timeout: 8000 });
      await click("Open workspace");
      await vi.waitFor(() => {
        expect(writes).toEqual([]);
        expect([...choice.options].map(o => o.text)).toEqual(["Choose a workspace", "New Team · Design"]);
      });
      expect(button("Open workspace")?.disabled).toBe(true);
      expect((await read()).active).toEqual(current);
      expect(writes).toEqual([]);
      await act(() => { choice.value = choice.options[1]!.value; choice.dispatchEvent(new Event("change", { bubbles: true })); });
      expectedWorkspace = process.env.MINI_P85_OTHER_WORKSPACE;
    }
    await click("Open workspace");
    await vi.waitFor(() => expect(root.querySelector("h1")?.textContent).toBe("New Team manages a few things"), { timeout: 8000 });
    const destinationLabel = sameName ? "New Team · General · new-team/delivery"
      : choiceReady ? "New Team · Design" : "New Team · Delivery";
    expect(root.textContent).toContain(`Workspace in use: ${destinationLabel}`);
    if (sameName) expect(root.textContent).not.toContain("new-team/design");
    const target = { account: connected.id, org: process.env.MINI_P85_ORG, workspace: `${connected.id}/${expectedWorkspace}` };
    expect((await read()).active).toEqual(target);
    expect(writes).toEqual([target]);
    const progress = localStorage.getItem(PROGRESS_KEY) ?? "";
    expect(Boolean(progress && !progress.includes(invite) && !progress.includes(pass))).toBe(true);
    await act(() => render(null, root));
    await mount();
    await vi.waitFor(() => expect(root.querySelector("h1")?.textContent).toBe("New Team manages a few things"));
    expect(root.textContent).toContain(`Workspace in use: ${destinationLabel}`);
    expect((await read()).active).toEqual(target);
    expect(writes).toEqual([target]);
    if (firstInviteApproval) expect(connects).toBe(1);
  } finally {
    releaseJoin();
    await act(() => render(null, root));
    root.remove(); localStorage.removeItem(PROGRESS_KEY); vi.unstubAllGlobals();
  }
}, 22000);
