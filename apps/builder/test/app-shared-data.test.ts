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
  sharedDataCapability,
  sharedDataManifest,
  sharedDataNotes,
  sharedDataProblems,
  sharedDataPromptText,
  sharedDataWorkerSource,
  usedSharedSets,
} from "../src/core/app/sharedData";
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
  // biome-ignore lint/security/noGlobalEval: test execution of generated worker source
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
      ["tb:bills:1", { id: "1", name: "Rent", dueDate: "2027-01-01", amount: 1200, paid: false, updatedAt: 200 }],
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
      { _id: "1", name: "Rent", dueDate: "2027-01-01", amount: 1200, paid: false },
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
    // biome-ignore lint/security/noGlobalEval: test boot runtime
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

  it("reads live Portal team collab room records when a Builder app has a teamKey in a team workspace", async () => {
    const tables = surfacesOf(OFFER_TABLE_HTML).tables ?? [];
    const src = sharedDataWorkerSource(tables, OFFER_TABLE_HTML, "ls:", "teamkey1");
    expect(src).toBeTruthy();
    const worker = new Function(`return ${src};`)() as Record<string, (input: unknown, ctx: unknown) => Promise<unknown>>;
    const capCalls: [string, string, Record<string, unknown>][] = [];
    const ctx = {
      context: { account: "acc_1", org: "org_1", workspace: "acc_1/ws_1" },
      cap: async (c: string, op: string, args: Record<string, unknown> = {}) => {
        capCalls.push([c, op, args]);
        if (c === "collab.room" && op === "read") {
          expect(args).toEqual({ room: "teamkey1.t-bills", scope: "workspace" });
          return {
            live: true,
            entries: [
              { id: "r1", value: { name: "Cloud hosting", dueDate: "2026-12-30", amount: 420, paid: false, updatedAt: 200 } },
              { id: "r2", value: { name: "Demo", demo: true, amount: 1, updatedAt: 300 } },
              { id: "r3", tomb: true, value: { name: "Deleted", amount: 99, updatedAt: 400 } },
            ],
          };
        }
        return {};
      },
    };
    const res = (await worker["shared.data.host.v1"]!({ set: "upcoming" }, ctx)) as { rows: Record<string, unknown>[] };
    expect(res.rows).toEqual([{ _id: "r1", name: "Cloud hosting", dueDate: "2026-12-30", amount: 420, paid: false }]);
    expect(capCalls[0]?.[0]).toBe("collab.room");
  });

  it.each(["empty", "only retired", "forbidden", "request_denied"])("team shared data never substitutes private records for %s", async (kind) => {
    const tables = surfacesOf(OFFER_TABLE_HTML).tables ?? [];
    const src = sharedDataWorkerSource(tables, OFFER_TABLE_HTML, "ls:", "teamkey1");
    const worker = new Function(`return ${src};`)() as Record<string, (input: unknown, ctx: unknown) => Promise<unknown>>;
    const calls: string[] = [];
    const ctx = {
      context: { account: "acc_1", org: "org_1", workspace: "acc_1/ws_1" },
      cap: async (c: string, op: string) => {
        calls.push(`${c}/${op}`);
        if (kind === "forbidden" || kind === "request_denied") throw Object.assign(new Error("Not shared with you."), { code: kind, detail: { code: "collab_forbidden" } });
        if (c === "collab.room") return { live: true, entries: kind === "empty" ? [] : [{ id: "tomb", tomb: true, value: { name: "old" } }, { id: "demo", value: { name: "demo", demo: true } }] };
        throw new Error("The private copy must not be read.");
      },
    };
    const result = worker["shared.data.host.v1"]!({ set: "upcoming" }, ctx);
    if (kind === "forbidden" || kind === "request_denied") await expect(result).rejects.toMatchObject({ code: kind });
    else await expect(result).resolves.toEqual({ rows: [] });
    expect(calls).toEqual(["collab.room/read"]);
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
    const result = (await worker["shared.data.host.v1"]!({ set: "upcoming" }, ctx)) as { rows: unknown[] };
    expect(result.rows).toMatchObject([{ _id: "r1", name: "Own", amount: 5 }]);
    expect(calls).toEqual(["storage.kv/list", "storage.kv/getMany"]);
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
});
