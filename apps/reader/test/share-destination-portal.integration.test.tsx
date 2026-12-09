// @vitest-environment happy-dom
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { ReviewPanel } from "../src/ReviewPanel";
import { ReviewClient, type PortalApi, type ReviewView } from "../src/review";

const binary = process.env.MINI_READER_SHARE_PORTAL;
const binarySha = "1011be63f6f5fbe2a0b604ce05b14a6b41749751f9ae9c16d614525a6dad3272";

it.skipIf(!binary).each(["switch to Beta", "switch back to Alpha"] as const)("shares the rendered Reader draft only to the last project: %s", async scenario => {
  const returning = scenario === "switch back to Alpha";
  const bin = resolve(binary!);
  expect(createHash("sha256").update(await readFile(bin)).digest("hex")).toBe(binarySha);
  const lease = createServer().listen(0, "127.0.0.1");
  await once(lease, "listening");
  const address = lease.address();
  if (!address || typeof address === "string") throw new Error("Could not bind loopback.");
  const listen = `127.0.0.1:${address.port}`;
  const origin = `http://${listen}`;
  await new Promise<void>((done, fail) => lease.close(error => error ? fail(error) : done()));
  const home = await mkdtemp(join(tmpdir(), "mini-reader-share-choice-"));
  const root = document.createElement("div");
  document.body.append(root);
  const proc = spawn(bin, ["portal", "--closed", "--listen", listen, "--public-url", origin, "--data", join(home, "portal")], {
    cwd: home,
    env: { HOME: home, MINI_HOME: home, MINI_KEYSTORE: "keyfile", MINI_SHELL_ENV: "0", PATH: "/usr/bin:/bin" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let logs = "";
  let exited = false;
  let launchFailed = false;
  proc.on("error", () => { launchFailed = true; });
  const stopped = new Promise<void>(done => proc.once("close", () => { exited = true; done(); }));
  for (const stream of [proc.stdout, proc.stderr]) stream.on("data", chunk => { logs += chunk.toString(); });
  let allowBeta!: () => void;
  const held = new Promise<void>(done => { allowBeta = done; });
  try {
    let setup = "";
    await viWait(() => {
      if (launchFailed || exited) throw new Error("The disposable Portal did not launch.");
      setup = logs.includes(`Mini portal running at ${origin}`) ? /Setup code:\s*([\w-]+)/.exec(logs)?.[1] ?? "" : "";
      return !!setup;
    });
    async function request<T>(method: string, path: string, token?: string, body?: unknown): Promise<T> {
      const response = await fetch(origin + "/portal/v1" + path, {
        method, redirect: "error", signal: AbortSignal.timeout(5000),
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      if (!response.ok) throw new Error(`Fixture Portal refused ${method} ${path} (${response.status}).`);
      return response.json() as Promise<T>;
    }
    const post = <T,>(path: string, body: unknown, token?: string) => request<T>("POST", path, token, body);
    type Created = { id: string };
    const operator = await post<{ token: string }>("/auth/register", { setupCode: setup, name: "Fixture teammate", email: "reviewer@fixture.test", password: randomUUID() });
    const { org } = await post<{ org: Created }>("/orgs", { name: "Fixture review org", slug: "fixture-review" }, operator.token);
    const { workspace } = await post<{ workspace: Created }>(`/orgs/${org.id}/workspaces`, { name: "Review workspace" }, operator.token);
    const { project: alpha } = await post<{ project: Created }>(`/workspaces/${workspace.id}/projects`, { name: "Alpha", slug: "alpha" }, operator.token);
    const { project: beta } = await post<{ project: Created }>(`/workspaces/${workspace.id}/projects`, { name: "Beta", slug: "beta" }, operator.token);
    const email = "author@fixture.test";
    const invite = await post<{ token: string }>(`/orgs/${org.id}/invites`, { email, role: "member", workspaceIds: [workspace.id] }, operator.token);
    const author = await post<{ token: string }>("/auth/register", { inviteToken: invite.token, name: "Fixture author", email, password: randomUUID() });
    const alphaPath = `/projects/${alpha.id}/document-reviews`, betaPath = `/projects/${beta.id}/document-reviews`;
    const bytes = new TextEncoder().encode("%PDF-1.4\n% synthetic exact audience fixture\n%%EOF\n");
    const old = await post<ReviewView>(alphaPath, { title: "Alpha original", fileName: "alpha.pdf", pdf: Buffer.from(bytes).toString("base64"), pages: [{ text: "Original fixture." }] }, author.token);
    const writes: string[] = [];
    let alphaReads = 0;
    const api: PortalApi = { request: async <T,>(_: string, method: string, path: string, body?: unknown) => {
      if (method === "GET" && path === alphaPath) {
        alphaReads++;
        if (returning && alphaReads > 1) await held;
      }
      if (method === "GET" && path === betaPath) await held;
      if (method === "POST") writes.push(path);
      return request<T>(method, path, author.token, body);
    } };
    const client = new ReviewClient(api, "fixture");
    let confirmed: ReviewView | undefined;
    await act(() => render(<ReviewPanel client={client} active={null} page={1} unavailable="" selection={() => ""}
      local={{ name: "beta.pdf", title: "Beta review", bytes, texts: ["Only the prepared fixture."], textReady: true }}
      projects={async () => [{ projectId: alpha.id, label: "Alpha" }, { projectId: beta.id, label: "Beta" }]}
      onOpen={() => {}} onGoto={() => {}} onChanged={view => { confirmed = view; }} onClose={() => {}} />, root));
    const project = root.querySelector<HTMLSelectElement>("#share-project")!;
    const target = root.querySelector<HTMLSelectElement>("#share-target")!;
    const form = root.querySelector<HTMLFormElement>("form.share")!;
    const submit = () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    const change = (field: HTMLSelectElement, value: string) => {
      field.value = value;
      field.dispatchEvent(new Event("change", { bubbles: true }));
    };
    await viWait(() => (target.textContent ?? "").includes("Alpha original"));
    await act(() => change(target, old.review.id));
    await act(() => {
      change(project, beta.id);
      if (returning) change(project, alpha.id);
      submit();
    });
    expect(writes).toEqual([]);
    expect(project.value).toBe(returning ? alpha.id : beta.id);
    if (returning) await viWait(() => alphaReads === 2);
    expect(form.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(true);
    expect(await request("GET", `/document-reviews/${old.review.id}`, operator.token)).toMatchObject({ review: { latestRevision: 1 } });
    allowBeta();
    await viWait(() => !form.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled);
    await act(() => { submit(); });
    await viWait(() => !!confirmed);
    expect(writes).toEqual([returning ? alphaPath : betaPath]);
    expect(confirmed?.review).toMatchObject({ projectId: returning ? alpha.id : beta.id, title: "Beta review" });
    const betaList = await request<{ reviews: { id: string }[] }>("GET", betaPath, operator.token);
    expect(betaList.reviews.map(row => row.id)).toEqual(returning ? [] : [confirmed?.review.id]);
    const alphaList = await request<{ reviews: { id: string }[] }>("GET", alphaPath, operator.token);
    expect(alphaList.reviews.map(row => row.id).sort()).toEqual((returning ? [old.review.id, (confirmed as NonNullable<typeof confirmed>).review.id] : [old.review.id]).sort());
    expect(await request("GET", `/document-reviews/${old.review.id}`, operator.token)).toMatchObject({ review: { latestRevision: 1 } });
  } finally {
    allowBeta();
    act(() => render(null, root));
    root.remove();
    if (!exited) proc.kill("SIGTERM");
    const timeout = setTimeout(() => { if (!exited) proc.kill("SIGKILL"); }, 3000);
    try { await stopped; } finally { clearTimeout(timeout); }
    await rm(home, { recursive: true, force: true });
  }
}, 20_000);

async function viWait(predicate: () => boolean) {
  const deadline = Date.now() + 4000;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error("Timed out waiting for the fixture workflow.");
    await act(async () => { await new Promise(done => setTimeout(done, 30)); });
  }
}
