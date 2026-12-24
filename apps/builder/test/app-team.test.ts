// @vitest-environment happy-dom
// Records a workspace shares, in the page Builder ships (docs/design/builder-team-data.md): the packaged boot, the app's
// script and Mini's own share script, run for two people against one pretend Portal.
import { Window } from "happy-dom";
import { describe, expect, it, vi } from "vitest";
import { withApp } from "../src/core/app/history";
import { isTeamKey, newTeamKey, teamKeyFor } from "../src/core/app/team";
import { draftOf } from "../src/core/blueprints";
import { revive } from "../src/core/edit";
import { installPackage } from "../src/core/package";
import { unzipStored } from "../src/core/zip";
import type { AppDraft, Draft } from "../src/core/types";

const TABLES = '<script type="application/json" data-mini-tables>{"deals":{"one":"deal","title":"name","fields":{"name":"text!","stage":"choice: New | Won"}}}</script>';
const SCRIPT = `
const deals = mini.table("deals"), list = document.getElementById("list");
window.people = () => mini.people();
const draw = () => { list.textContent = deals.all().map((d) => d.name + ":" + d.stage).join(","); };
deals.onChange(draw); draw();
document.getElementById("add").addEventListener("click", () => { deals.add({ name: document.getElementById("name").value }); });
document.getElementById("win").addEventListener("click", () => { deals.update(deals.all()[0].id, { stage: "Won" }); });
document.body.setAttribute("data-started", "");
`;
const html = (tables = TABLES, script = SCRIPT) => `<!doctype html><html><head><title>Deals</title></head><body><main class="page"><ul id="list"></ul><input id="name"><button id="add">Add</button><button id="win">Win</button></main>${tables}<script>${script}</script></body></html>`;
const app = (page = html()): AppDraft => ({ html: page, header: { name: "Deals", description: "Deals.", icon: "list", permissions: [] }, turns: [], head: -1, snapshots: {} });
const draft = (page = html()): Draft => withApp(draftOf("focus"), app(page));
const pageOf = (d: Draft) => unzipStored(installPackage(d))["ui/index.html"] ?? "";

describe("which apps can share", () => {
  it("an app gets one key, keeps it through changes and storage, and carries it only when it keeps records", () => {
    const d = draft();
    expect(isTeamKey(d.teamKey)).toBe(true);
    expect(withApp(d, app()).teamKey).toBe(d.teamKey);
    expect(revive(JSON.parse(JSON.stringify(d)), "focus").teamKey).toBe(d.teamKey);
    expect(newTeamKey()).not.toBe(newTeamKey());
    expect(teamKeyFor(d, { tables: [{} as never] })).toBe(d.teamKey);
    expect(pageOf(d)).toContain(`"team":"${d.teamKey}"`);
    const none = draft(html("", "document.title = localStorage.getItem('app:x') || 'x';"));
    expect(pageOf(none)).not.toContain("__mbTeam =");
    expect(pageOf(none)).not.toContain('"team"');
  });
});

/** One Portal room per name, and each person's own Mini: storage, a shell that sends the handshake, and the way to the Portal. */
function office(d: Draft) {
  const rooms = new Map<string, { head: number; entries: Record<string, { value?: unknown; tomb?: true; seq: number; at: number; by: string }> }>();
  const people: { send(data: Record<string, unknown>): void }[] = [];
  const portal: string[] = [];
  function person(id: string, role = "member", o: { team?: boolean } = {}) {
    const win = new Window({ url: "http://127.0.0.1:7561/apps/x/ui/index.html" });
    const kv = new Map<string, unknown>(), toShell: Record<string, unknown>[] = [];
    const shell = { postMessage: (m: Record<string, unknown>) => { toShell.push(m); } };
    const json = (status: number, data: unknown) => ({ ok: status < 300, status, headers: { get: () => null }, json: async () => JSON.parse(JSON.stringify(data)) });
    const fetch = async (url: string, init: { method: string; body?: string }) => {
      const path = url.replace("http://127.0.0.1:7561", ""), a = init.body ? JSON.parse(init.body) : {};
      if (path.startsWith("/api/v1/cap/storage.kv/")) {
        const op = path.split("/").pop();
        if (op === "getPrefix" || op === "getPrefixGuarded") return json(200, { entries: [...kv].filter(([k]) => k.startsWith(a.prefix)).map(([key, value]) => ({ key, value })) });
        if (op === "list" || op === "listGuarded") return json(200, { keys: [...kv.keys()].filter((k) => k.startsWith(a.prefix ?? "")) });
        if (op === "get" || op === "getGuarded") return json(200, { value: kv.get(a.key) });
        if (op === "getMany" || op === "getManyGuarded") return json(200, { values: Object.fromEntries((a.keys as string[]).filter((k) => kv.has(k)).map((k) => [k, kv.get(k)])) });
        if (op === "set" || op === "setGuarded") { kv.set(a.key, a.value); return json(200, { ok: true }); }
        if (op === "setMany" || op === "setManyGuarded") { for (const [k, v] of Object.entries(a.entries)) kv.set(k, v); return json(200, { ok: true }); }
        if (op === "delete" || op === "deleteGuarded") { kv.delete(a.key); return json(200, { ok: true }); }
        if (op === "deleteMany" || op === "deleteManyGuarded") { for (const k of a.keys) kv.delete(k); return json(200, { ok: true }); }
        return json(400, { error: { code: "invalid_input", message: `storage.kv has no operation ${op}` } });
      }
      const m = /^\/api\/v1\/collab\/workspace\/([^/]+)\/([^/?]+)(\/ops)?\?/.exec(path);
      if (!m) return json(404, { error: { code: "not_found", message: `No ${path}` } });
      portal.push(`${id} ${init.method} ${m[2]}${m[3] ?? ""}`);
      const name = m[2] ?? "", room = rooms.get(name) ?? { head: 0, entries: {} };
      rooms.set(name, room);
      const canWrite = role !== "viewer";
      if (init.method === "GET") return json(200, { v: 1, room: name, head: room.head, entries: room.entries, arrangement: {}, role, roomGeneration: "initial", capabilities: { canRead: true, canWrite, canArrange: canWrite, canManage: role === "admin" } });
      if (!canWrite) return json(403, { error: { code: "forbidden", message: "No." } });
      const applied = (a.ops as { op: string; id: string; value: unknown }[]).map((op, i) => {
        room.entries[op.id] = { ...(op.op === "del" ? { tomb: true as const } : { value: op.value }), seq: ++room.head, at: Date.now(), by: id };
        return { i, seq: room.head, at: Date.now() };
      });
      for (const p of people) p.send({ type: "host.event", event: { type: "portal.collab.ops", orgId: "org_1", account: "acc_1", scope: { kind: "workspace", workspaceId: "ws_1" }, target: { kind: "collab", id: `acme.deals/${name}` }, data: { head: room.head, roomGeneration: "initial", session: a.session } } });
      return json(200, { head: room.head, roomGeneration: "initial", applied, rejected: [] });
    };
    const send = (data: Record<string, unknown>) => win.dispatchEvent(new win.MessageEvent("message", { source: shell as never, data: { mini: 1, ...data } }));
    const page = pageOf(d), scripts = [...page.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)].filter((s) => !/json/.test(s[1] ?? "")).map((s) => s[2] ?? "");
    win.document.write(page.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, ""));
    const env = { window: win, globalThis: win, document: win.document, parent: shell, addEventListener: win.addEventListener.bind(win), fetch, MutationObserver: win.MutationObserver, WebSocket: undefined, navigator: win.navigator };
    // As in a page, what one script puts on the window is there for the next.
    new Function(...Object.keys(env), scripts[0] ?? "")(...Object.values(env));
    new Function("window", "document", "__mb", scripts[1] ?? "")(win, win.document, (win as unknown as { __mb: unknown }).__mb);
    const context = o.team === false ? { workspace: "local:w" } : { workspace: "ws_1", account: "acc_1", org: "org_1" };
    const write = role !== "viewer";
    send({ type: "init", hostUrl: "http://127.0.0.1:7561", token: `token-of-${id}`, app: { id: "acme.deals", version: "0.1.0" }, context, ...(o.team === false ? {} : { collab: { kind: "workspace", key: "w:acc_1/org_1/ws_1", account: "acc_1", orgId: "org_1", workspaceId: "ws_1", label: { workspace: "Sales", org: "Acme" }, role, capabilities: { canRead: true, canWrite: write, canArrange: write, isPersonal: false }, self: { id, name: id } } }) });
    const el = (s: string) => win.document.querySelector(s) as unknown as HTMLElement & { value: string };
    const self = {
      win, kv, toShell, send, el,
      list: () => el("#list").textContent, bar: () => el("[data-mini-team-bar]")?.textContent ?? "",
      add: (name: string) => { el("#name").value = name; el("#add").click(); },
      press: (label: string) => {
        const b = [...win.document.querySelectorAll("[data-mini-team-bar] button")].find((x) => x.textContent === label);
        if (!b) throw new Error(`no "${label}" in "${self.bar()}"`);
        // As a person presses it: the line does not listen to a click a script makes.
        const e = new win.MouseEvent("click", { bubbles: true, cancelable: true });
        Object.defineProperty(e, "isTrusted", { value: true });
        b.dispatchEvent(e);
      },
    };
    people.push(self);
    return self;
  }
  return { rooms, person, portal, text: () => JSON.stringify([...rooms.values()]) };
}
const see = (what: () => unknown, want: unknown) => vi.waitFor(() => expect(what()).toEqual(want), { timeout: 3000 });
const says = (p: { bar(): string }, text: string) => vi.waitFor(() => expect(p.bar()).toContain(text), { timeout: 3000 });

describe("two people and one app", () => {
  it("records are private until one shares and the other joins; then both see and change the same ones", async () => {
    const o = office(draft()), sam = o.person("Sam");
    await says(sam, "Only you can see these records");
    sam.add("Acme");
    await see(sam.list, "Acme:New");
    await vi.waitFor(() => expect([...sam.kv.keys()].some((k) => k.startsWith("tb:deals:"))).toBe(true));
    expect(o.text()).not.toContain("Acme");

    sam.press("Share");
    await says(sam, "Share this app's records with Sales?");
    sam.press("Share with my 1 record");
    await says(sam, "Shared with Sales");
    expect(sam.list()).toBe("Acme:New");

    const kim = o.person("Kim");
    await says(kim, "Sam shares this app's records with Sales.");
    kim.add("Kim's own");
    await see(kim.list, "Kim's own:New");
    expect(o.text()).not.toContain("Kim's own");
    kim.press("Open the shared records");
    await see(kim.list, "Acme:New");
    kim.el("#win").click();
    await see(sam.list, "Acme:Won");
    const names = (p: typeof sam) => JSON.stringify((p.win as unknown as { people(): unknown }).people());
    await see(() => names(sam), '[{"name":"Kim","me":false},{"name":"Sam","me":true}]');
    await see(() => names(kim), '[{"name":"Kim","me":true},{"name":"Sam","me":false}]');
    sam.add("Beta");
    await see(kim.list, "Acme:Won,Beta:New");

    kim.press("Manage"); await says(kim, "Sam shared them.");
    kim.press("Use only my own records");
    await see(kim.list, "Kim's own:New");
  });

  it("a viewer who tries to change a shared record is told, and sees what is really there", async () => {
    const o = office(draft()), sam = o.person("Sam");
    await says(sam, "Only you");
    sam.press("Share"); await says(sam, "Share this app"); sam.press("Share with Sales");
    await says(sam, "Shared with Sales");
    sam.add("Acme");
    const vi1 = o.person("Vi", "viewer");
    await says(vi1, "Sam shares");
    vi1.press("Open the shared records");
    await see(vi1.list, "Acme:New");
    await says(vi1, "You can look but not change them.");
    vi1.el("#win").click();
    // In Mini's own line over the app, with what they typed to copy.
    const line = () => (vi1.el("[data-mini-saves]") as HTMLElement | null)?.shadowRoot?.querySelector("section")?.textContent ?? "";
    await vi.waitFor(() => expect(line()).toContain("That wasn't savedYou can look at these records but not change them.Copy itGot it"), { timeout: 3000 });
    await see(vi1.list, "Acme:New");
    expect(o.portal.filter((c) => c.startsWith("Vi POST"))).toEqual([]);
  });

  it("Mini's Agent changes shared records as the person: with their name and their role, and never the private ones", async () => {
    const d = draft(), o = office(d), sam = o.person("Sam");
    const ask = async (p: typeof sam, what: string, args: object) => {
      const id = `c${Math.random()}`;
      p.send({ type: "command", id, name: `${d.id}.deals.${what}-shared.v1`, args });
      return vi.waitFor(() => { const m = p.toShell.find((x) => x.re === id) as { output?: { item?: Record<string, unknown> }; error?: { message: string } } | undefined; if (!m) throw new Error("no answer"); return m; }, { timeout: 3000 });
    };
    // Asked while the app is still opening.
    expect((await ask(sam, "change", { name: "X" })).error?.message).toBe("These records are not shared.");
    await says(sam, "Only you");
    expect(sam.list()).toBe("");
    sam.press("Share"); await says(sam, "Share this app"); sam.press("Share with Sales");
    await says(sam, "Shared with Sales");
    const kim = o.person("Kim");
    await says(kim, "Sam shares"); kim.press("Open the shared records"); await says(kim, "Shared with");
    const made = await ask(kim, "change", { name: "Acme" });
    expect(made.output?.item).toMatchObject({ name: "Acme", stage: "New" });
    await see(sam.list, "Acme:New");
    expect(o.text()).toContain('"addedBy":"Kim"');
    await ask(sam, "change", { id: "Acme", stage: "won" });
    await see(kim.list, "Acme:Won");
    expect((await ask(sam, "change", { id: "Acme", stage: "Lost" })).error?.message).toMatch(/New or Won/);
    const vi1 = o.person("Vi", "viewer");
    await says(vi1, "Sam shares"); vi1.press("Open the shared records"); await see(vi1.list, "Acme:Won");
    for (const [what, args] of [["change", { name: "Vi's" }], ["change", { id: "Acme", stage: "New" }], ["remove", { id: "Acme" }]] as const)
      expect((await ask(vi1, what, args)).error?.message).toBe("You can look at these records but not change them.");
    expect(o.portal.filter((c) => c.startsWith("Vi POST"))).toEqual([]);
    await ask(kim, "remove", { id: "Acme" });
    await see(sam.list, "");
  });

  it("an app that can share declares those changes as ones that reach others, so the Agent is asked in every mode", () => {
    const m = JSON.parse(unzipStored(installPackage(draft()))["manifest.json"] ?? "{}") as { actions: { id: string; sideEffect: string; handler: string }[] };
    expect(m.actions.filter((a) => a.id.endsWith("-shared.v1")).map((a) => [a.id.split(".").at(-2), a.sideEffect, a.handler])).toEqual([["change-shared", "external", "ui"], ["remove-shared", "destructive", "ui"]]);
  });

  it("in a personal workspace nothing about sharing shows and the Portal is never asked", async () => {
    const o = office(draft()), me = o.person("Me", "member", { team: false });
    await vi.waitFor(() => expect(me.el("[data-started]")).toBeTruthy());
    me.add("Acme");
    await see(me.list, "Acme:New");
    expect(me.bar()).toBe("");
    expect((me.win as unknown as { people(): unknown }).people()).toEqual([]);
    expect(o.portal).toEqual([]);
  });

  it("the app's script is given no way to the Portal or the token", async () => {
    const o = office(draft()), sam = o.person("Sam");
    await says(sam, "Only you");
    const mb = JSON.stringify(Object.keys((sam.win as unknown as { __mbTeam: object }).__mbTeam));
    expect(mb).toBe('["open","version"]');
    expect(JSON.stringify(sam.toShell)).not.toContain("token-of");
  });
});
