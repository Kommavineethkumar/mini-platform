// An app as Builder ships it, run for one or two people: the packaged boot, the app's script, Mini's own share script and its
// Records window, each over their own pretend Mini and all against one pretend Portal.
import { Window } from "happy-dom";
import { levelOf, readRoles, type TeamLevel } from "@mini/sdk/team-roles";
import { installPackage } from "../src/core/package";
import type { Draft } from "../src/core/types";
import { unzipStored } from "../src/core/zip";

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** Both changes of one record, or null where the two changed the same field. */
function together(base: Record<string, unknown>, mine: Record<string, unknown>, theirs: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const k of new Set([...Object.keys(base), ...Object.keys(mine), ...Object.keys(theirs)])) {
    if (!same(mine[k], theirs[k]) && !same(theirs[k], base[k]) && !same(mine[k], base[k])) return null;
    const v = same(mine[k], base[k]) ? theirs[k] : mine[k];
    if (v !== undefined) out[k] = v;
  }
  return out;
}

/** `levels`: a Portal that holds each person to what was said they can do (crates/mini-portal/src/service/collab_roles.rs), and says so. */
/** One Portal room per name, and each person's own Mini: storage, a shell that sends the handshake, and the way to the Portal. */
export function office(d: Draft, on: { levels?: true; /** A Portal that keeps what records were before. */ past?: boolean; /** A Portal that puts two people's changes of different fields together, as crates/mini-portal/src/service/collab_merge.rs does. */ merges?: true } = {}) {
  const was: Record<string, { id: string; seq: number; kind: string; by: string; began: number; at: number; before?: unknown; after?: unknown }[]> = {};
  const rooms = new Map<string, { head: number; entries: Record<string, { value?: unknown; tomb?: true; seq: number; at: number; by: string }> }>();
  const people: { send(data: Record<string, unknown>): void }[] = [];
  const portal: string[] = [];
  const changed = (name: string, head: number, session: unknown) => { for (const p of people) p.send({ type: "host.event", event: { type: "portal.collab.ops", orgId: "org_1", account: "acc_1", scope: { kind: "workspace", workspaceId: "ws_1" }, target: { kind: "collab", id: `acme.deals/${name}` }, data: { head, roomGeneration: "initial", session } } }); };
  /** What Mini's own window for who can do what writes: how far everybody goes, or one person. */
  const say = (by: string, can: TeamLevel, person?: string) => {
    const [name, room] = [...rooms].find(([n]) => n.endsWith(".sharing")) ?? [];
    if (!name || !room) throw new Error("nothing is shared");
    const put = (id: string, value: unknown) => { room.entries[id] = { value, seq: ++room.head, at: Date.now(), by }; };
    if (!person || !room.entries.roles) put("roles", { all: person ? "edit" : can, owner: { id: by, name: by }, by: { id: by, name: by }, at: Date.now() });
    if (person) put(`role-${person}`, { can, name: person, by: { id: by, name: by }, at: Date.now() });
    changed(name, room.head, "shell");
  };
  function person(id: string, role = "member", o: { team?: boolean; kv?: [string, unknown][]; version?: string } = {}) {
    const win = new Window({ url: "http://127.0.0.1:7561/apps/x/ui/index.html" });
    const kv = new Map<string, unknown>(o.kv), saved: { text(): Promise<string> }[] = [], toShell: Record<string, unknown>[] = [];
    const shell = { postMessage: (m: Record<string, unknown>) => { toShell.push(m); } };
    const json = (status: number, data: unknown) => ({ ok: status < 300, status, headers: { get: () => null }, json: async () => JSON.parse(JSON.stringify(data)) });
    const fetch = async (url: string, init: { method: string; body?: string }) => {
      const path = url.replace("http://127.0.0.1:7561", ""), a = init.body ? JSON.parse(init.body) : {};
      if (path.startsWith("/api/v1/cap/storage.kv/")) {
        const op = path.split("/").pop();
        if (self.refuse.length > 0 && /^(set|delete)/.test(op ?? "") && /"(?:tb|fl):/.test(init.body ?? "")) {
          const now = self.refuse.includes(1);
          self.refuse = self.refuse.map((n) => n - 1).filter((n) => n > 0);
          if (now) return json(503, { error: { code: "unavailable", message: "Mini is starting again." } });
        }
        if (op === "getPrefix" || op === "getPrefixGuarded") return json(200, { entries: [...kv].filter(([k]) => k.startsWith(a.prefix)).map(([key, value]) => ({ key, value })) });
        if (op === "list" || op === "listGuarded") return json(200, { keys: [...kv.keys()].filter((k) => k.startsWith(a.prefix ?? "")) });
        if (op === "get" || op === "getGuarded") return json(200, { value: kv.get(a.key) });
        if (op === "getMany" || op === "getManyGuarded") return json(200, { values: Object.fromEntries((a.keys as string[]).filter((k) => kv.has(k)).map((k) => [k, kv.get(k)])) });
        if (op === "set" || op === "setGuarded") { kv.set(a.key, a.value); return json(200, { ok: true }); }
        if (op === "setMany" || op === "setManyGuarded") { for (const [k, v] of Object.entries(a.entries)) kv.set(k, v); return json(200, { ok: true }); }
        if (op === "delete" || op === "deleteGuarded") { kv.delete(a.key); return json(200, { ok: true }); }
        if (op === "deleteMany" || op === "deleteManyGuarded") { for (const k of a.keys) kv.delete(k); return json(200, { ok: true }); }
        // What a change made with no way to the Portal is kept with.
        if (op === "compareExchange") {
          const swapped = a.expected.present === kv.has(a.key) && (!a.expected.present || JSON.stringify(kv.get(a.key)) === JSON.stringify(a.expected.value));
          if (swapped) { if (a.replacement.present) kv.set(a.key, a.replacement.value); else kv.delete(a.key); }
          return json(200, { swapped });
        }
        return json(400, { error: { code: "invalid_input", message: `storage.kv has no operation ${op}` } });
      }
      const m = /^\/api\/v1\/collab\/workspace\/([^/]+)\/([^/?]+)(\/ops|\/presence|\/past)?\?/.exec(path);
      if (!m) return json(404, { error: { code: "not_found", message: `No ${path}` } });
      if (self.portal === "down") return json(502, { error: { code: "network_error", message: "The portal cannot be reached." } });
      if (self.portal === "gone") return json(404, { error: { code: "not_found", message: "Workspace not found." } });
      // Being there changes no record.
      if (m[3] !== "/presence") portal.push(`${id} ${init.method} ${m[2]}${m[3] ?? ""}`);
      const name = m[2] ?? "", room = rooms.get(name) ?? { head: 0, entries: {} };
      rooms.set(name, room);
      const canWrite = role !== "viewer", control = rooms.get(name.replace(/\..*$/, ".sharing"))?.entries ?? {};
      const said = control.sharing?.value as { by?: { id?: string } } | undefined, runs = role === "admin" || said?.by?.id === id;
      const roles = readRoles(control), level = !canWrite && levelOf(roles, id) !== "none" ? "view" : runs ? "manage" : levelOf(roles, id);
      if (on.levels && level === "none" && !name.endsWith(".sharing")) return json(403, { error: { code: "collab_forbidden", message: "No." } });
      if (m[3] === "/past") return json(200, { days: 90, names: {}, changes: [...(was[name] ?? [])].reverse() });
      if (init.method === "GET") return json(200, { v: 1, room: name, head: room.head, entries: room.entries, arrangement: {}, role, roomGeneration: "initial", capabilities: { canRead: true, canWrite, canArrange: canWrite, canManage: role === "admin" }, ...(on.levels || on.past ? { made: { can: on.levels ? level : canWrite ? "manage" : "view", ...(on.past ? { past: true } : {}) } } : {}) });
      if (m[3] === "/presence") {
        for (const p of people) p.send({ type: "host.event", event: { type: "portal.collab.presence", orgId: "org_1", account: "acc_1", scope: { kind: "workspace", workspaceId: "ws_1" }, target: { kind: "collab", id: `acme.deals/${name}` }, data: { peer: a } } });
        return json(200, {});
      }
      if (!canWrite) return json(403, { error: { code: "forbidden", message: "No." } });
      if (m[3] === "/ops" && name.includes(".t-") && self.hold) { self.held++; await self.hold; }
      if (self.full && name.endsWith(self.full)) return json(413, { error: { code: "too_large", message: "This room is full." } });
      const ops = a.ops as { op: string; id: string; value: unknown; ifSeq?: number; base?: Record<string, unknown> }[], rejected: object[] = [];
      const theirs = (op: string) => { const v = room.entries[op]?.value as { addedById?: string } | undefined; return !!v && v.addedById !== id; };
      const may = (op: string) => !on.levels || (name.includes(".t-") ? level === "edit" || level === "manage" || (level === "add" && !theirs(op)) : !/^role/.test(op) || level === "manage");
      const applied = ops.flatMap((op, i) => {
        if (!may(op.id)) { rejected.push({ i, id: op.id, code: "not_yours" }); return []; }
        // Two people at once: whoever comes second is told what is there now.
        const had = room.entries[op.id];
        const joined = on.merges && op.base && had?.value && had.seq !== op.ifSeq ? together(op.base, op.value as Record<string, unknown>, had.value as Record<string, unknown>) : null;
        if (joined) { op.value = joined; delete op.ifSeq; }
        if (op.ifSeq !== undefined && op.ifSeq !== (had && !had.tomb ? had.seq : 0)) { rejected.push({ i, code: "conflict", ...(had ? { current: { id: op.id, ...had } } : {}) }); return []; }
        const before = room.entries[op.id]?.value;
        room.entries[op.id] = { ...(op.op === "del" ? { tomb: true as const } : { value: op.value }), seq: ++room.head, at: Date.now(), by: id };
        (was[name] ??= []).push({ id: op.id, seq: room.head, kind: op.op === "del" ? "gone" : before ? "edit" : "add", by: id, began: Date.now(), at: Date.now(), before, after: op.value });
        return [{ i, seq: room.head, at: Date.now(), ...(joined ? { value: joined } : {}) }];
      });
      changed(name, room.head, a.session);
      if (name.includes(".t-")) {
        // Nothing goes out that would take the place of what is there whatever that is by now.
        for (const op of ops) if (op.op !== "arr" && op.ifSeq === undefined && !op.base) self.blind.push(`${op.op} ${op.id}`);
        if (self.late) await self.late;
      }
      return json(200, { head: room.head, roomGeneration: "initial", applied, rejected });
    };
    const send = (data: Record<string, unknown>) => win.dispatchEvent(new win.MessageEvent("message", { source: shell as never, data: { mini: 1, ...data } }));
    const files = unzipStored(installPackage(d)), page = files["ui/index.html"] ?? "", scripts = [...page.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)].filter((s) => !/json/.test(s[1] ?? "")).map((s) => s[2] ?? "");
    // What the app declares about its tables stays in the page: its script reads it there.
    win.document.write(page.replace(/<script\b(?![^>]*json)[^>]*>[\s\S]*?<\/script>/g, ""));
    const env = { window: win, globalThis: win, document: win.document, parent: shell, addEventListener: win.addEventListener.bind(win), fetch, MutationObserver: win.MutationObserver, WebSocket: undefined, navigator: win.navigator };
    const more = { Blob: win.Blob, URL: { createObjectURL: (b: { text(): Promise<string> }) => { saved.push(b); return "blob:x"; }, revokeObjectURL: () => {} } };
    // As in a page, what one script puts on the window is there for the next.
    new Function(...Object.keys(env), scripts[0] ?? "")(...Object.values(env));
    // happy-dom has no Option constructor; every browser does.
    // biome-ignore lint/complexity/useArrowFunction: the page calls it with new, which an arrow function does not allow
    const Option = function (words: string, value: string) { const o = win.document.createElement("option"); o.textContent = words; o.setAttribute("value", value); return o; };
    new Function("window", "document", "__mb", "Option", "scrollTo", scripts[1] ?? "")(win, win.document, (win as unknown as { __mb: unknown }).__mb, Option, () => {});
    // The window for records is a file beside the page: here it is there from the start.
    new Function("window", "document", ...Object.keys(more), files["ui/records.js"] ?? "")(win, win.document, ...Object.values(more));
    new Function("window", "document", ...Object.keys(more), files["ui/reports.js"] ?? "")(win, win.document, ...Object.values(more));
    const context = o.team === false ? { workspace: "local:w" } : { workspace: "ws_1", account: "acc_1", org: "org_1" };
    const write = role !== "viewer";
    send({ type: "init", hostUrl: "http://127.0.0.1:7561", token: `token-of-${id}`, app: { id: "acme.deals", version: o.version ?? "0.1.0" }, context, ...(o.team === false ? {} : { collab: { kind: "workspace", key: "w:acc_1/org_1/ws_1", account: "acc_1", orgId: "org_1", workspaceId: "ws_1", label: { workspace: "Sales", org: "Acme" }, role, capabilities: { canRead: true, canWrite: write, canArrange: write, isPersonal: false }, self: { id, name: id } } }) });
    const el = (s: string) => win.document.querySelector(s) as unknown as HTMLElement & { value: string };
    const self = {
      win, kv, saved, toShell, send, el,
      /** Which of the next writes of records are refused, counted from 1, as by a Mini that is starting again. */
      refuse: [] as number[],
      /** What becomes of the way to the Portal: it cannot be reached, or this person is not in the workspace any more. */
      portal: "up" as "up" | "down" | "gone",
      /** Changes to records reach the Portal once this settles: what others do meanwhile comes first. */
      hold: null as null | Promise<void>,
      held: 0,
      /** The table that takes nothing more. */
      full: "",
      /** The Portal took the changes, and its answer comes once this settles. */
      late: null as null | Promise<void>,
      blind: [] as string[],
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
  /** Something the Mini of one of them writes by itself, outside the app. */
  const write = (by: string, name: string, id: string, value: unknown) => {
    const room = rooms.get(name) ?? { head: 0, entries: {} };
    rooms.set(name, room);
    room.entries[id] = { value, seq: ++room.head, at: Date.now(), by };
    for (const p of people) p.send({ type: "host.event", event: { type: "portal.collab.ops", orgId: "org_1", account: "acc_1", scope: { kind: "workspace", workspaceId: "ws_1" }, target: { kind: "collab", id: `acme.deals/${name}` }, data: { head: room.head, roomGeneration: "initial" } } });
  };
  return { rooms, /** What was ever done in each room. */ was, person, portal, say, changed, write, text: () => JSON.stringify([...rooms.values()]) };
}
