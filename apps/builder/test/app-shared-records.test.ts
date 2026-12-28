// @vitest-environment happy-dom
// `mini.records("customer")` (src/core/app/sharedRecords.ts): what a page asks for, what that puts in its manifest, and what the page is
// told as other apps are found, chosen, said no to and gone.
import { checkManifest } from "@mini/sdk/vite";
import { describe, expect, it, vi } from "vitest";
import { checkApp } from "../src/core/app/check";
import { withApp } from "../src/core/app/history";
import { kindOf, kindWords, tableKind } from "../src/core/app/recordKinds";
import { appBootSource } from "../src/core/app/runtime";
import { sharedDataManifest } from "../src/core/app/sharedData";
import { type RecordsInfo, recordChooser, recordsNotes, type SharedRecordRow, sharedRecordsBootSource, usedRecordKinds } from "../src/core/app/sharedRecords";
import { surfacesOf } from "../src/core/app/surfaces";
import { draftOf } from "../src/core/blueprints";
import { draftToManifest } from "../src/core/generate";
import type { AppDraft } from "../src/core/types";

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Visits</title></head><body><main><h1>Visits</h1></main>
<script>const customers = mini.records("clients"); customers.watch(function (rows, info) {});</script></body></html>`;
const TABLES = (tables: unknown) => `<!doctype html><html lang="en"><head><title>x</title><script type="application/json" data-mini-tables>${JSON.stringify(tables)}</script></head><body><script>mini.table("a");</script></body></html>`;
const CRM = { app: "local.crm", appName: "Clients", set: "customers", title: "Customers", fields: [{ id: "name", name: "Name", kind: "text" }, { id: "city", name: "City", kind: "text" }], record: { kind: "customer", one: "customer", name: "name", table: "customers" } };
const SHOP = { app: "local.shop", appName: "Shop", set: "buyers", title: "Buyers", fields: [{ id: "who", name: "Who", kind: "text" }], record: { kind: "customer", one: "customer", name: "who" } };

const manifestOf = (html: string) =>
  draftToManifest({ ...withApp(draftOf("focus"), { html, header: { name: "Visits", description: "Visits.", icon: "grid", permissions: [] } } as unknown as AppDraft), id: "local.visits", name: "Visits", version: "1.0.0" });

describe("the kinds of record", () => {
  it("gives one name to the words people use for the same thing", () => {
    expect([kindOf("Customers"), kindOf("client"), kindOf("Companies"), kindOf("team members"), kindOf("  ")]).toEqual(["customer", "customer", "company", "person", ""]);
    expect(kindWords("company")).toEqual({ one: "company", many: "companies" });
    expect(tableKind({ name: "clients", one: "entry" } as never)).toBe("customer");
  });

  it("reads them from the script, and says so when one is worked out while the app runs", () => {
    expect(usedRecordKinds(PAGE)).toEqual({ kinds: ["customer"], words: { clients: "customer" }, loose: false });
    const loose = PAGE.replace('mini.records("clients")', "mini.records(kind)");
    expect(checkApp(loose, { icon: "grid" }).filter((p) => p.code === "app.records")).toHaveLength(1);
    expect(checkApp(PAGE, { icon: "grid" }).filter((p) => p.severity === "error")).toEqual([]);
    // Said in a comment is not used.
    expect(surfacesOf(PAGE.replace("const customers =", "// ")).recordsRead).toBeUndefined();
  });

  it("asks for them in the manifest once, beside sets the page names itself", () => {
    const caps = (html: string) => manifestOf(html).capabilities as Array<{ id: string; kinds?: string[] }>;
    expect(checkManifest(manifestOf(PAGE))).toEqual([]);
    expect(caps(PAGE).map((c) => c.id)).toContain("storage.kv");
    const both = PAGE.replace("customers.watch", 'mini.shared.read("local.crm", "customers"); mini.records("bill"); customers.watch');
    const shared = caps(both).filter((c) => c.id === "shared.data");
    expect(shared).toHaveLength(1);
    expect(shared[0]?.kinds).toEqual(["bill", "customer"]);
    expect(recordsNotes(both)).toEqual(["It can use bills and customers from other apps you choose. Mini asks you about each app."]);
    expect(sharedRecordsBootSource("<script>mini.table('a')</script>")).toBe("");
  });
});

describe("what an app with tables shares when it says nothing", () => {
  const offer = (tables: unknown) => {
    const html = TABLES(tables);
    return sharedDataManifest(surfacesOf(html).tables ?? [], html) as Array<{ id: string; fields: Array<{ id: string; ref?: string }>; record?: { kind: string; name: string; table?: string } }>;
  };

  it("offers each table as records, links by the other table, and leaves out personal and long fields", () => {
    const sets = offer({
      customers: { one: "customer", many: "customers", title: "name", fields: { name: "text!", city: "text", email: "email", salary: "number", notes: "long", photo: "file" } },
      visits: { one: "visit", many: "visits", title: "topic", fields: { topic: "text!", customer: "link:customers", day: "date" } },
    });
    expect(sets.map((s) => [s.id, s.record?.kind, s.record?.name, s.record?.table])).toEqual([["customers", "customer", "name", "customers"], ["visits", "visit", "topic", "visits"]]);
    expect(sets[0]?.fields.map((f) => f.id)).toEqual(["name", "city"]);
    expect(sets[1]?.fields.find((f) => f.id === "customer")).toBeTruthy();
  });

  it("keeps a table to itself when told to", () => {
    expect(offer({ customers: { one: "customer", title: "name", shareData: false, fields: { name: "text!" } } })).toEqual([]);
  });
});

// ---- the page --------------------------------------------------------------------------------------

type Handle = { watch(fn: (rows: SharedRecordRow[], info: RecordsInfo) => void): () => void; choose(): Promise<RecordsInfo>; list(): Promise<{ rows: SharedRecordRow[]; info: RecordsInfo }> };

/** The page over a host that keeps `sets`; `answer` decides what a watch says. */
async function page(sets: Array<typeof CRM & { allowed?: boolean }> | (() => unknown), o: { kv?: Record<string, unknown>; answer?: (app: string) => unknown; beforeChoice?: () => Promise<void>; preview?: boolean } = {}) {
  const { Window: HappyWindow } = await import("happy-dom");
  const iso = new HappyWindow();
  const win = iso as unknown as Window & { __mb: { kv(h: unknown, o?: unknown): unknown; start(fn: (l: unknown, s: unknown, m: unknown) => unknown): Promise<void> } };
  new Function("window", "document", "addEventListener", appBootSource(surfacesOf(PAGE), PAGE))(win, iso.document, iso.addEventListener.bind(iso));
  const kv = o.kv ?? {};
  const watched: string[] = [];
  let push: (ev: { watchId?: string; changed?: boolean; ended?: boolean }) => void = () => {};
  let invalidate: (keys: string[] | null) => void = () => {};
  const rows: Record<string, unknown[]> = {
    "local.crm": [{ _id: "c2", name: "Zed & Co", city: "Oslo" }, { _id: "c1", name: "Acme", city: "Rome" }, { _id: null, name: "Too long an id" }],
    "local.shop": [{ _id: "b1", who: "Bella" }],
  };
  win.__mb.kv({
    ...(o.preview ? { dump: () => ({}) } : {}),
    cap: async (c: string, op: string, args: Record<string, unknown>) => {
      if (c === "storage.kv") {
        if (op === "get") {
          if (args.key === "records/v1/customer") await o.beforeChoice?.();
          return { value: kv[args.key as string] ?? null };
        }
        if (op === "set") kv[args.key as string] = args.value;
        return op === "getPrefix" ? { entries: [] } : { ok: true };
      }
      if (op === "find") {
        if (typeof sets === "function") return sets();
        return { sets: sets.map((s) => ({ allowed: false, ...s })) };
      }
      if (op === "watch") {
        watched.push(args.app as string);
        const other = o.answer?.(args.app as string);
        if (other) throw other;
        return { watchId: `w-${args.app}`, leaseMs: 60_000, data: { rows: rows[args.app as string] } };
      }
      if (op === "read") return { rows: rows[args.app as string] };
      return { ok: true };
    },
    watch: (fn: typeof invalidate) => { invalidate = fn; },
    onSharedEvent: (fn: typeof push) => {
      push = fn;
      return () => {};
    },
  });
  let handle!: Handle;
  await win.__mb.start((_l, _s, mini) => {
    handle = (mini as { records(word: string): Handle }).records("clients");
  });
  const seen: Array<[SharedRecordRow[], RecordsInfo]> = [];
  const last = () => seen.at(-1)!;
  return { iso, handle, kv, watched, rows, seen, last, push: (ev: Parameters<typeof push>[0]) => push(ev), invalidate: () => invalidate(null), watch: () => handle.watch((r, i) => seen.push([r, i])) };
}

describe("mini.records in the page", () => {
  it("reads nothing until the person chose, then gives the records by name with where they are from", async () => {
    const p = await page([CRM]);
    p.watch();
    await vi.waitFor(() => expect(p.last()[1].state).toBe("choose"));
    expect(p.last()[1].says).toBe("Choose which app your customers come from.");
    expect(p.watched).toEqual([]);

    await p.handle.choose();
    await vi.waitFor(() => expect(p.last()[1].state).toBe("ready"));
    expect(p.last()[0].map((r) => [r.ref, r.name, r.appName, r.values.city])).toEqual([["local.crm/customers/c1", "Acme", "Clients", "Rome"], ["local.crm/customers/c2", "Zed & Co", "Clients", "Oslo"]]);
    expect(p.kv["records/v1/customer"]).toEqual({ apps: [{ app: "local.crm", set: "customers", appName: "Clients" }] });

    p.rows["local.crm"] = [{ _id: "c1", name: "Acme", city: "Paris" }];
    p.push({ watchId: "w-local.crm", changed: true });
    await vi.waitFor(() => expect(p.last()[0].map((r) => r.values.city)).toEqual(["Paris"]));
    await p.iso.happyDOM.close();
  });

  it("puts two apps' records in one list, and never asks by itself about one not allowed", async () => {
    const both = { apps: [{ app: "local.crm", set: "customers", appName: "Clients" }, { app: "local.shop", set: "buyers", appName: "Shop" }] };
    const one = await page([{ ...CRM, allowed: true }, SHOP as never], { kv: { "records/v1/customer": both } });
    one.watch();
    await vi.waitFor(() => expect(one.last()[1].state).toBe("ready"));
    expect(one.watched).toEqual(["local.crm"]);
    expect(one.last()[1].says).toContain("may not read customers from Shop");
    const two = await page([{ ...CRM, allowed: true }, { ...(SHOP as never as typeof CRM), allowed: true }], { kv: { "records/v1/customer": both } });
    const got = await two.handle.list();
    expect(got.rows.map((r) => r.name)).toEqual(["Acme", "Bella", "Zed & Co"]);
    await Promise.all([one.iso.happyDOM.close(), two.iso.happyDOM.close()]);
  });

  it("retires prior rows when current discovery explicitly removes the grant", async () => {
    let allowed = true;
    const chosen = { apps: [{ app: "local.crm", set: "customers", appName: "Clients" }] };
    const p = await page(() => ({ sets: [{ ...CRM, allowed }] }), { kv: { "records/v1/customer": chosen } });
    const stop = p.watch();
    try {
      await vi.waitFor(() => expect(p.last()[1].state).toBe("ready"));
      expect(p.last()[0].map((r) => r.name)).toEqual(["Acme", "Zed & Co"]);
      allowed = false;
      p.invalidate();
      await vi.waitFor(() => expect(p.last()[1].state).toBe("asks"));
      expect(p.last()[0]).toEqual([]);
      expect(p.last()[1].sources[0]).toMatchObject({ count: 0, state: "asks" });
      // An event for the retired watch cannot return those rows or ask again by itself.
      p.push({ watchId: "w-local.crm", changed: true });
      await Promise.resolve();
      expect(p.last()[0]).toEqual([]);
      expect(p.watched).toEqual(["local.crm"]);
    } finally { stop(); await p.iso.happyDOM.close(); }
  });

  it("does not let an older discovery restore access after a newer refusal", async () => {
    let allowed = true, reads = 0, finds = 0;
    let release = () => {};
    const paused = new Promise<void>((resolve) => { release = resolve; });
    const chosen = { apps: [{ app: "local.crm", set: "customers", appName: "Clients" }] };
    const p = await page(() => { finds++; return { sets: [{ ...CRM, allowed }] }; }, {
      kv: { "records/v1/customer": chosen }, beforeChoice: async () => { if (++reads === 1) await paused; },
    });
    const stop = p.watch();
    try {
      await vi.waitFor(() => expect([finds, reads]).toEqual([1, 1]));
      // The first discovery itself must settle so the next look actually fetches a newer answer.
      // Its separate choice read is still paused and can return late after the newer refusal.
      await new Promise((resolve) => setTimeout(resolve, 0));
      allowed = false;
      p.invalidate();
      await vi.waitFor(() => expect(finds).toBe(2));
      await vi.waitFor(() => expect(p.last()[1].state).toBe("asks"));
      release();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(p.last()[1].state).toBe("asks");
      expect(p.last()[0]).toEqual([]);
      expect(p.watched).toEqual([]);
    } finally { release(); stop(); await p.iso.happyDOM.close(); }
  });

  it("says plainly that an app is gone, said no to, or that there is none", async () => {
    const had = { kv: { "records/v1/customer": { apps: [{ app: "local.crm", set: "customers", appName: "Clients" }] } } };
    const gone = await page([], had);
    expect((await gone.handle.list()).info).toMatchObject({ state: "gone", says: "Clients is not here any more, or no longer keeps customers." });
    const none = await page([]);
    expect((await none.handle.list()).info).toMatchObject({ state: "none", says: "None of your apps keeps customers yet." });
    const no = await page([CRM], { answer: () => Object.assign(new Error("Not allowed."), { status: 403, code: "forbidden", detail: { reason: "user_denied" } }) });
    no.watch();
    await no.handle.choose();
    await vi.waitFor(() => expect(no.last()[1].state).not.toBe("looking"));
    expect(no.last()[0]).toEqual([]);
    expect(no.last()[1].says).not.toBe("");
    const old = await page(() => {
      throw Object.assign(new Error("unknown op"), { status: 404, code: "not_found" });
    });
    expect((await old.handle.list()).info).toMatchObject({ state: "problem", says: "Update Mini to use records from your other apps." });
    await Promise.all([gone, none, no, old].map((p) => p.iso.happyDOM.close()));
  });

  it("shows made-up records in Builder's preview, and says they are", async () => {
    const p = await page([CRM], { preview: true });
    const { rows, info } = await p.handle.list();
    expect([rows.length, rows[0]?.name, info.sample]).toEqual([3, "Sample customer one", true]);
    await p.iso.happyDOM.close();
  });
});

describe("the window for choosing", () => {
  it("gives what is ticked, or nothing when it is closed", async () => {
    let root: ShadowRoot | undefined;
    const attach = Element.prototype.attachShadow;
    vi.spyOn(Element.prototype, "attachShadow").mockImplementation(function (this: Element, init) {
      root = attach.call(this, init);
      return root;
    });
    const apps = [{ key: "a/x", name: "Clients", note: "Customers", on: true }, { key: "b/y", name: "Shop", note: "Buyers", on: false }];
    const press = (text: string) => [...root!.querySelectorAll("button")].find((b) => b.textContent === text)!.click();
    const picked = recordChooser(document, { one: "customer", many: "customers" }, apps);
    expect(root!.querySelector("h2")?.textContent).toBe("Where do your customers come from?");
    root!.querySelectorAll("input")[1]!.checked = true;
    press("Use these");
    expect(await picked).toEqual(["a/x", "b/y"]);
    const left = recordChooser(document, { one: "customer", many: "customers" }, apps);
    press("Cancel");
    expect(await left).toBeNull();
    expect(document.querySelector("mini-record-apps")).toBeNull();
    vi.restoreAllMocks();
  });
});
