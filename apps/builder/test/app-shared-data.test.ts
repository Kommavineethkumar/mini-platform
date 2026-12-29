// @vitest-environment happy-dom
// Tests for live shared data (`shared.data` / `sharedData`) in Builder HTML apps:
// offering live data from `data-mini-tables` (`shareData`) or `data-mini-shared`, executing the generated
// QuickJS worker handler `"shared.data.host.v1"`, and consuming live data via `mini.shared.read` / `mini.shared.watch`.
import { checkManifest } from "@mini/sdk/vite";
import { describe, expect, it, vi } from "vitest";
import { checkApp } from "../src/core/app/check";
import { commit, withApp } from "../src/core/app/history";
import { appBootSource } from "../src/core/app/runtime";
import {
  readOfferedSharedData,
  sharedDataCalls,
  sharedDataCapability,
  sharedDataManifest,
  sharedDataNotes,
  sharedDataProblems,
  sharedDataPromptText,
  sharedDataWorkerSource,
  usedSharedSets,
} from "../src/core/app/sharedData";
import { readTables } from "../src/core/app/records";
import { appWorkerSource, surfacesOf } from "../src/core/app/surfaces";
import { draftOf } from "../src/core/blueprints";
import { draftToManifest } from "../src/core/generate";
import { installPackage } from "../src/core/package";
import { unzipStored } from "../src/core/zip";

const OFFER_TABLE_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Bills</title>
<script type="application/json" data-mini-tables>
{
  "bills": {
    "one": "bill",
    "many": "bills",
    "title": "name",
    "shareData": { "id": "upcoming", "title": "Upcoming bills", "description": "Bill names, due dates and amounts." },
    "fields": {
      "name": "text!",
      "dueDate": "date",
      "amount": "number",
      "paid": "yesno",
      "receipt": "file"
    }
  }
}
</script></head>
<body><main><h1>Bills</h1></main>
<script>
const bills = mini.table("bills");
bills.all();
</script></body></html>`;

const OFFER_LS_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Scores</title>
<script type="application/json" data-mini-shared>
[
  {
    "id": "latest",
    "title": "Latest scores",
    "description": "Recent scores saved locally.",
    "from": "ls:scores",
    "fields": [
      { "id": "player", "name": "Player", "kind": "text" },
      { "id": "points", "name": "Points", "kind": "number" }
    ]
  }
]
</script></head>
<body><main><h1>Scores</h1></main>
<script>localStorage.setItem("scores", "[]");</script></body></html>`;

const CONSUME_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Overview</title></head>
<body><main><h1>Overview</h1><ul id="list"></ul></main>
<script>
if (typeof mini !== "undefined" && mini.shared) {
  mini.shared.watch("dev.mini.bills", "upcoming", function (data) {
    document.getElementById("list").textContent = String((data.rows || []).length);
  });
}
</script></body></html>`;

function evalWorker(source: string): Record<string, (input: unknown, ctx: unknown) => Promise<unknown>> {
  const body = source.replace(/export\s+default\s+/, "return ");
  // Test execution of generated worker source
  return new Function(body)() as Record<string, (input: unknown, ctx: unknown) => Promise<unknown>>;
}

describe("Builder HTML apps live shared.data", () => {
  it("generates a contract-valid manifest.sharedData and working shared.data.host.v1 worker from table shareData", async () => {
    const surfaces = surfacesOf(OFFER_TABLE_HTML);
    expect(surfaces.sharedOffer).toBe(true);
    expect(surfaces.tables?.length).toBe(1);

    const sets = sharedDataManifest(surfaces.tables ?? [], OFFER_TABLE_HTML);
    expect(sets).toHaveLength(1);
    expect(sets[0]).toMatchObject({
      id: "upcoming",
      title: "Upcoming bills",
      description: "Bill names, due dates and amounts.",
    });
    // File fields are skipped automatically because sharedData only carries scalar kinds.
    const fields = sets[0]?.fields as { id: string; kind: string }[];
    expect(fields.map((f) => [f.id, f.kind])).toEqual([
      ["name", "text"],
      ["dueDate", "date"],
      ["amount", "number"],
      ["paid", "flag"],
    ]);

    const app = await commit(undefined, {
      html: OFFER_TABLE_HTML,
      header: { name: "Bills", description: "Track bills.", icon: "bill", permissions: [] },
      ask: "Bills tracker",
      status: "done",
      reply: "@@SAY done",
      at: 1,
    });
    const draft = { ...withApp(draftOf("focus"), app), id: "com.acme.bills", name: "Bills", version: "1.0.0" };
    const manifest = draftToManifest(draft);
    expect(checkManifest(manifest)).toEqual([]);
    expect(manifest.sharedData).toEqual(sets);
    expect((manifest.entry as { worker?: string }).worker).toBe("worker.js");

    const workerSrc = appWorkerSource(draft, draft.app!);
    expect(workerSrc).toContain("shared.data.host.v1");
    const worker = evalWorker(workerSrc!);

    const kv = new Map<string, unknown>([
      // Another record was joined into this one: other apps may still know it by that id.
      ["tb:bills:1", { id: "1", name: "Rent", dueDate: "2027-01-01", amount: 1200, paid: false, "~:joined": ["0"], updatedAt: 200 }],
      ["tb:bills:2", { id: "2", name: "Internet", dueDate: "2027-01-05", amount: "49.5", paid: true, updatedAt: 300 }],
      ["tb:bills:demo", { id: "demo", name: "Example", demo: true, updatedAt: 500 }],
    ]);
    const ctx = {
      cap: async (cap: string, op: string, args: Record<string, unknown>) => {
        expect(cap).toBe("storage.kv");
        if (op === "list") return { keys: [...kv.keys()].filter((k) => k.startsWith(String(args.prefix ?? ""))) };
        if (op === "getMany") {
          const out: Record<string, unknown> = {};
          for (const k of args.keys as string[]) if (kv.has(k)) out[k] = kv.get(k);
          return { values: out };
        }
        return {};
      },
    };

    const res = (await worker["shared.data.host.v1"]!({ set: "upcoming" }, ctx)) as { rows: Record<string, unknown>[] };
    expect(res.rows).toEqual([
      { _id: "2", name: "Internet", dueDate: "2027-01-05", amount: 49.5, paid: true },
      { _id: "1", _was: ["0"], name: "Rent", dueDate: "2027-01-01", amount: 1200, paid: false },
    ]);
    await expect(worker["shared.data.host.v1"]!({ set: "missing" }, ctx)).rejects.toMatchObject({ code: "not_found" });
  });

  it("supports offering localStorage arrays via data-mini-shared blocks", async () => {
    const src = sharedDataWorkerSource([], OFFER_LS_HTML, "ls:");
    expect(src).not.toBeNull();
    const worker = evalWorker(`export default ${src};`);
    const ctx = {
      cap: async (_c: string, op: string, args: Record<string, unknown>) => {
        if (op === "get" && args.key === "ls:scores") return { value: JSON.stringify([{ player: "Ada", points: 42 }]) };
        return { value: null };
      },
    };
    const res = (await worker["shared.data.host.v1"]!({ set: "latest" }, ctx)) as { rows: Record<string, unknown>[] };
    expect(res.rows).toEqual([{ player: "Ada", points: 42 }]);
    expect(sharedDataNotes([], OFFER_LS_HTML)).toContain("Your other apps can use its latest scores. Mini asks you about each app first.");
  });

  it("derives shared.data capability, packages event bridging, and streams live updates via mini.shared.watch", async () => {
    expect(usedSharedSets(CONSUME_HTML).pairs).toEqual([{ app: "dev.mini.bills", set: "upcoming" }]);
    expect(sharedDataCapability(CONSUME_HTML)).toHaveLength(1);
    expect(sharedDataCapability(CONSUME_HTML)[0]?.id).toBe("shared.data");
    expect(checkApp(CONSUME_HTML, { icon: "grid" }).filter((p) => p.severity === "error")).toEqual([]);

    const app = await commit(undefined, {
      html: CONSUME_HTML,
      header: { name: "Overview", description: "Live bills overview.", icon: "grid", permissions: [] },
      ask: "Overview",
      status: "done",
      reply: "@@SAY done",
      at: 1,
    });
    const draft = { ...withApp(draftOf("focus"), app), id: "com.acme.overview", name: "Overview", version: "1.0.0" };
    const manifest = draftToManifest(draft);
    expect(checkManifest(manifest)).toEqual([]);
    expect((manifest.capabilities as { id: string }[]).some((c) => c.id === "shared.data")).toBe(true);

    const files = unzipStored(installPackage(draft));
    expect(files["ui/index.html"]).toContain("bootSharedData");
    expect(files["ui/index.html"]).toContain('"shared":true');

    // Execute appBootSource inside an isolated Window so configurable:false properties do not affect test teardown.
    const { Window: HappyWindow } = await import("happy-dom");
    const iso = new HappyWindow();
    const win = iso as unknown as Window & { __mb?: { kv(h: unknown, o?: unknown): unknown; start(fn: (l: unknown, s: unknown, m: unknown) => unknown): Promise<void> } };
    const boot = appBootSource(surfacesOf(CONSUME_HTML), CONSUME_HTML);
    // Test boot runtime
    new Function("window", "document", "addEventListener", boot)(win, iso.document, iso.addEventListener.bind(iso));

    let pushEvent: ((ev: { watchId?: string; changed?: boolean; ended?: boolean }) => void) | undefined;
    const capCalls: Array<[string, string, Record<string, unknown>]> = [];
    const cap = vi.fn(async (c: string, op: string, args: Record<string, unknown>) => {
      capCalls.push([c, op, args]);
      if (c === "storage.kv" && op === "getPrefix") return { entries: [] };
      if (c === "shared.data" && op === "watch") {
        return { watchId: "w-1", leaseMs: 60_000, data: { app: "dev.mini.bills", set: "upcoming", rows: [{ name: "Rent" }] } };
      }
      if (c === "shared.data" && op === "read") {
        return { app: "dev.mini.bills", set: "upcoming", rows: [{ name: "Rent" }, { name: "Water" }] };
      }
      return { ok: true };
    });
    win.__mb!.kv({
      cap,
      onSharedEvent: (fn: (ev: { watchId?: string; changed?: boolean; ended?: boolean }) => void) => {
        pushEvent = fn;
        return () => {
          pushEvent = undefined;
        };
      },
    });

    const received: unknown[] = [];
    let stopWatch: (() => void) | undefined;
    await win.__mb!.start((_ls, _ss, mini) => {
      const m = mini as { shared?: { watch: (a: string, s: string, cb: (d: unknown) => void) => () => void } };
      expect(m.shared).toBeDefined();
      stopWatch = m.shared!.watch("dev.mini.bills", "upcoming", (d) => received.push(d));
    });

    await vi.waitFor(() => expect(received).toHaveLength(1));
    expect((received[0] as { rows: unknown[] }).rows).toHaveLength(1);

    // Trigger live host update event and verify re-read fires.
    pushEvent?.({ watchId: "w-1", changed: true });
    await vi.waitFor(() => expect(received).toHaveLength(2));
    expect((received[1] as { rows: unknown[] }).rows).toHaveLength(2);

    stopWatch?.();
    expect(capCalls.some(([c, op, a]) => c === "shared.data" && op === "unwatch" && a.watchId === "w-1")).toBe(true);
    await iso.happyDOM.close();
  });

  it("validates malformed data-mini-shared blocks and unknown sets, and injects dynamic prompt guidance only when relevant", () => {
    const bad = `<script type="application/json" data-mini-shared>[{"id":"Bad ID","title":"","description":"","from":"missing","fields":[]}]</script><script>mini.shared.read("not-valid", "Bad");</script>`;
    const probs = sharedDataProblems(bad, []);
    expect(probs.length).toBeGreaterThanOrEqual(2);

    const known = [{ app: "dev.mini.bills", appName: "Bills", set: "upcoming", title: "Upcoming bills", description: "Due soon.", fields: [{ id: "name", name: "Name", kind: "text" as const }] }];
    expect(sharedDataProblems(CONSUME_HTML, [], known)).toEqual([]);
    const unknown = CONSUME_HTML.replace("upcoming", "nonexistent");
    expect(sharedDataProblems(unknown, [], known)).toHaveLength(1);

    expect(sharedDataPromptText("Build a tip calculator")).toBe("");
    expect(sharedDataPromptText("Share live data with other apps")).toContain("LIVE SHARED DATA BETWEEN MINI APPS");
    expect(sharedDataPromptText("Show upcoming bills", known)).toContain("dev.mini.bills / upcoming");
  });

  describe("records a team shares", () => {
    const AT = "collab/v1/t/w:acc_1/org_1/ws_1/teamkey1.t-";
    const row = (name: string) => ({ name, dueDate: "2026-12-30", amount: 420, paid: false });
    const names = (r: unknown) => (r as { rows: { name: string }[] }).rows.map((x) => x.name);
    /** An app whose person joined round 5 of the sharing, unless `kv` says otherwise. */
    const rows = async (o: { rooms: (name: string) => unknown; kv?: Record<string, unknown>; reads?: string[] }) => {
      const src = sharedDataWorkerSource(surfacesOf(OFFER_TABLE_HTML).tables ?? [], OFFER_TABLE_HTML, "ls:", "teamkey1");
      const worker = new Function(`return ${src};`)() as Record<string, (input: unknown, ctx: unknown) => Promise<unknown>>;
      const kv: Record<string, unknown> = {
        "tb:bills:m1": { id: "m1", ...row("Mine"), updatedAt: 1 },
        "team/v1/in-use": { at: AT },
        "team/v1/teamkey1/w:acc_1/org_1/ws_1": { choice: { round: 5, using: "team" } },
        [`${AT}bills/e/r1`]: { value: row("On this device"), at: 10 },
        ...o.kv,
      };
      return worker["shared.data.host.v1"]?.(
        { set: "upcoming" },
        {
          context: { account: "acc_1", org: "org_1", workspace: "acc_1/ws_1" },
          cap: async (c: string, op: string, a: { room?: string; scope?: string; key?: string; prefix?: string; keys?: string[] }) => {
            if (c === "collab.room") return o.rooms(String(a.room));
            if (op === "get") return { value: kv[String(a.key)] ?? null };
            if (op === "list") {
              o.reads?.push(String(a.prefix));
              return { keys: Object.keys(kv).filter((k) => k.startsWith(String(a.prefix))) };
            }
            return { values: Object.fromEntries((a.keys ?? []).map((k) => [k, kv[k]])) };
          },
        },
      );
    };
    const sharing = (on: boolean, at = 5) => ({ live: true, entries: [{ id: "sharing", value: { on, at, by: { id: "u1", name: "Asha" } } }] });
    const live = {
      live: true,
      entries: [
        { id: "r1", value: row("Cloud hosting"), at: 100 },
        { id: "r2", value: { ...row("Demo"), demo: true }, at: 300 },
        { id: "r3", tomb: true, value: row("Deleted"), at: 400 },
        { id: "r4", value: row("Newest"), at: 200 },
      ],
    };
    const refuse = (code: string) => () => Promise.reject(Object.assign(new Error("No."), { code }));

    it("are what other apps get while this person uses them, the last changed first", async () => {
      expect(names(await rows({ rooms: (r) => (r === "teamkey1.sharing" ? sharing(true) : r === "teamkey1.t-bills" ? live : null) }))).toEqual(["Newest", "Cloud hosting"]);
    });

    it("have their times on this person's clock", async () => {
      vi.stubEnv("TZ", "Europe/London");
      try {
        const entries = [{ id: "r1", value: { ...row("2026-12-29T02:30"), "~at:name": "2026-12-29T02:30+05:30" }, at: 1 }];
        expect(names(await rows({ rooms: (r) => (r === "teamkey1.sharing" ? sharing(true) : { live: true, entries }) }))).toEqual(["2026-12-28T21:00"]);
      } finally { vi.unstubAllEnvs(); }
    });

    it("stay out of other apps for a person who has not joined, or keeps their own", async () => {
      const rooms = (r: string) => (r === "teamkey1.sharing" ? sharing(true) : live);
      expect(names(await rows({ rooms, kv: { "team/v1/in-use": null } }))).toEqual(["Mine"]);
      // Joined an earlier round, and somebody shared again since.
      expect(names(await rows({ rooms: (r) => (r === "teamkey1.sharing" ? sharing(true, 9) : live) }))).toEqual(["Mine"]);
    });

    it("stop for other apps as soon as somebody stops sharing, also while the app itself is closed", async () => {
      expect(names(await rows({ rooms: (r) => (r === "teamkey1.sharing" ? sharing(false) : live) }))).toEqual(["Mine"]);
    });

    it("are not read from this device once the Portal lets the person see none of them", async () => {
      expect(names(await rows({ rooms: refuse("forbidden") }))).toEqual(["Mine"]);
      expect(names(await rows({ rooms: (r) => (r === "teamkey1.sharing" ? sharing(true) : refuse("forbidden")()) }))).toEqual([]);
    });

    it.each(["control", "table"])("a typed role read refusal from %s does not read private or pending rows", async (where) => {
      const reads: string[] = [];
      const deny = () => { throw Object.assign(new Error("Not shared with you."), { code: "forbidden", detail: { code: "collab_forbidden" } }); };
      await expect(rows({
        rooms: (r) => where === "control" || r !== "teamkey1.sharing" ? deny() : sharing(true), reads,
      })).rejects.toMatchObject({ code: "forbidden", detail: { code: "collab_forbidden" } });
      expect(reads).toEqual([]);
    });

    it("does not read cached or pending rows offline after a confirmed read refusal", async () => {
      const reads: string[] = [], kv = { [`${AT}bills/access-removed`]: true };
      await expect(rows({ rooms: refuse("upstream_error"), kv, reads })).rejects.toMatchObject({ code: "forbidden", detail: { code: "collab_forbidden" } });
      expect(reads).toEqual([]);
      // A fresh successful live read is a current receipt, not the retired offline copy.
      expect(names(await rows({ rooms: (r) => r === "teamkey1.sharing" ? sharing(true) : live, kv }))).toEqual(["Newest", "Cloud hosting"]);
    });

    it.each(["empty", "only retired"])("team shared data never substitutes private records for %s", async (kind) => {
      const reads: string[] = [];
      const entries = kind === "empty" ? [] : [{ id: "tomb", tomb: true, value: { name: "old" } }, { id: "demo", value: { name: "demo", demo: true } }];
      expect(await rows({ rooms: (r) => r === "teamkey1.sharing" ? sharing(true) : { live: true, entries }, reads })).toEqual({ rows: [] });
      // The current worker may read this table's pending queue, but neither the private table nor the cached table.
      expect(reads).toEqual([`${AT}bills/q2/`]);
    });

    it("keeps a request_denied read refusal distinct from a temporarily unavailable source", async () => {
      const reads: string[] = [];
      const deny = () => { throw Object.assign(new Error("Not shared with you."), { code: "request_denied", detail: { code: "collab_forbidden" } }); };
      await expect(rows({ rooms: (r) => r === "teamkey1.sharing" ? sharing(true) : deny(), reads })).rejects.toMatchObject({ code: "request_denied" });
      expect(reads).toEqual([]);
    });

    it("come from this device without a connection, with what this person changed meanwhile", async () => {
      expect(names(await rows({ rooms: refuse("upstream_error") }))).toEqual(["On this device"]);
      const kv = {
        [`${AT}bills/e/r5`]: { value: row("Taken off"), at: 11 },
        [`${AT}bills/q2/000000000000002-a`]: { id: "2", op: { op: "del", id: "r5" } },
        [`${AT}bills/q2/000000000000001-a`]: { id: "1", op: { op: "set", id: "n1", value: row("Added offline") } },
      };
      expect(names(await rows({ rooms: refuse("upstream_error"), kv }))).toEqual(["Added offline", "On this device"]);
    });
  });

  it("keeps the ordinary personal-only offered table read", async () => {
    const tables = surfacesOf(OFFER_TABLE_HTML).tables ?? [];
    const src = sharedDataWorkerSource(tables, OFFER_TABLE_HTML, "ls:", "teamkey1");
    const worker = new Function(`return ${src};`)() as Record<string, (input: unknown, ctx: unknown) => Promise<unknown>>;
    const calls: string[] = [];
    const ctx = { cap: async (c: string, op: string) => {
      calls.push(`${c}/${op}`);
      if (c === "storage.kv" && op === "list") return { keys: ["tb:bills:r1"] };
      if (c === "storage.kv" && op === "getMany") return { values: { "tb:bills:r1": { name: "Own", amount: 5 } } };
      throw new Error("Unexpected call.");
    } };
    if (!worker["shared.data.host.v1"]) throw new Error("Missing offered-table read action in fixture.");
    const result = (await worker["shared.data.host.v1"]({ set: "upcoming" }, ctx)) as { rows: unknown[] };
    expect(result.rows).toMatchObject([{ _id: "r1", name: "Own", amount: 5 }]);
    expect(calls).toEqual(["storage.kv/list", "storage.kv/getMany"]);
  });

  it("goes on with a watch that ran out in a tab that was not on screen, once the app is shown again", async () => {
    const { Window: HappyWindow } = await import("happy-dom");
    const iso = new HappyWindow({ url: "http://localhost/" });
    const doc = iso.document as unknown as Document;
    const hide = (on: boolean) => doc.documentElement.toggleAttribute("data-frame-hidden", on);
    let watches = 0;
    const got: unknown[] = [];
    const calls = sharedDataCalls(
      doc,
      { cap: async (_c: string, op: string, a: { watchId?: string }) => (op === "watch" && !a.watchId ? { watchId: `w${++watches}`, leaseMs: 90_000, data: { rows: [{ n: watches }] } } : { leaseMs: 90_000 }) } as never,
      { maxWatch: 4 },
    );
    vi.useFakeTimers();
    try {
      const stop = calls.watch("dev.mini.a", "rows", (d) => got.push(d));
      await vi.advanceTimersByTimeAsync(10);
      hide(true);
      await vi.advanceTimersByTimeAsync(100_000);
      expect(watches).toBe(1);
      hide(false);
      await vi.advanceTimersByTimeAsync(10);
      expect([watches, got.at(-1)]).toEqual([2, { rows: [{ n: 2 }] }]);
      stop();
      hide(true);
      hide(false);
      await vi.advanceTimersByTimeAsync(10);
      expect(watches).toBe(2);
    } finally {
      vi.useRealTimers();
      await iso.happyDOM.close();
    }
  });

  it("streams live team collab updates through mini.sharedData.watch and tears down via unwatch", async () => {
    const { Window: HappyWindow } = await import("happy-dom");
    const iso = new HappyWindow({ url: "http://localhost/" });
    const win = iso.window as unknown as Window & {
      __mb?: {
        kv: (host: unknown, opts: unknown) => void;
        start: (fn: (ls: unknown, ss: unknown, mini: unknown) => void) => Promise<void>;
      };
    };
    new Function("window", "document", appBootSource(undefined, ""))(win, win.document);

    let pushEvent: ((ev: { watchId?: string; changed?: boolean; ended?: boolean }) => void) | undefined;
    let reads = 0;
    const capCalls: [string, string, Record<string, unknown>][] = [];
    win.__mb!.kv(
      {
        cap: async (c: string, op: string, a: Record<string, unknown>) => {
          capCalls.push([c, op, a]);
          if (c === "shared.data" && op === "watch") {
            return { watchId: "w-team", leaseMs: 60_000, data: { rows: [{ id: "t1", name: "Roadmap" }] } };
          }
          if (c === "shared.data" && op === "read") {
            reads += 1;
            return { rows: [{ id: "t1", name: "Roadmap" }, { id: "t2", name: "Budget" }] };
          }
          return {};
        },
        onSharedEvent: (fn: (ev: { watchId?: string; changed?: boolean; ended?: boolean }) => void) => {
          pushEvent = fn;
          return () => {
            pushEvent = undefined;
          };
        },
      },
      { notify: false, uses: ["shared.data"] },
    );

    const received: unknown[] = [];
    let stop: (() => void) | undefined;
    await win.__mb!.start((_ls, _ss, mini) => {
      const m = mini as { sharedData?: { watch: (a: string, s: string, cb: (d: unknown) => void) => () => void } };
      expect(m.sharedData?.watch).toBeTypeOf("function");
      stop = m.sharedData!.watch("dev.mini.tables", "team-tables", (d) => received.push(d));
    });

    await vi.waitFor(() => expect(received).toHaveLength(1));
    pushEvent?.({ watchId: "w-team", changed: true });
    await vi.waitFor(() => expect(received).toHaveLength(2));
    expect(reads).toBe(1);
    expect((received[1] as { rows: unknown[] }).rows).toHaveLength(2);

    stop?.();
    expect(capCalls.some(([c, op, a]) => c === "shared.data" && op === "unwatch" && a.watchId === "w-team")).toBe(true);
    await iso.happyDOM.close();
  });

  it("leaves out how to reach a person and what they eat, and keeps a date that has the word in it", () => {
    const { tables } = readTables('<script type="application/json" data-mini-tables>{"guests":{"one":"guest","many":"guests","fields":{"name":"text!","contact":"text","contactNext":"date","food":"text","table":"text"}}}</script>');
    expect(readOfferedSharedData("", tables).sets[0]?.fields.map((f) => f.id)).toEqual(["name", "contactNext", "table"]);
  });
});
