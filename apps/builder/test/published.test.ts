// Going on with an app after it is published (docs/design/builder-updates.md): which version people have, what is new since, what
// they would stop seeing, and an earlier version put back whatever the chat did since.
import { describe, expect, it } from "vitest";
import type { AppHeader } from "../src/core/app/format";
import { APP_BUDGET_BYTES, commit, keepSource, MAX_SNAPSHOTS, undo, withApp } from "../src/core/app/history";
import { keepAsk, lossesBetween } from "../src/core/app/keeps";
import { fileKeeper, FILE_LIMITS } from "../src/core/app/files";
import { readTables } from "../src/core/app/records";
import { draftOf } from "../src/core/blueprints";
import { revive } from "../src/core/edit";
import { named } from "../src/core/naming";
import { earlierVersions, isOnScreen, keptAfter, liveLine, liveVersion, lossesIn, markedOut, MAX_SENT, putBack, sentName, sinceLive, withSent } from "../src/core/published";
import { sendingOf } from "../src/core/sending";
import type { Draft, SentVersion } from "../src/core/types";
import { forLocalInstall } from "../src/ui/PublishMenu";

const header: AppHeader = { name: "Leads", description: "Sales leads.", icon: "list", permissions: ["storage.kv"] };
const page = (fields: Record<string, string>, more = "", tables: object = {}) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Leads</title></head><body><main><h1>Leads</h1>${more}</main>
<script type="application/json" data-mini-tables>${JSON.stringify({ leads: { one: "lead", title: "company", fields }, ...tables })}</script><script>mini.table("leads").all();</script></body></html>`;
const V1 = { company: "text!", phone: "text" };

async function first(): Promise<Draft> {
  const app = await commit(undefined, { html: page(V1), header, ask: "Track leads", status: "done", at: 1 });
  return { ...withApp(draftOf("focus"), app), projectId: "p1", id: "com.acme.leads-a1b2c3", name: "Leads", version: "1.0.0", surfaces: ["main"] };
}
const change = async (d: Draft, html: string, ask: string): Promise<Draft> => withApp(d, await commit(d.app, { html, ask, status: "done" }));
/** Published as Publish does it, then known to have gone out. */
async function publish(d: Draft, to: "mini" | "shared" | "file" = "mini"): Promise<Draft> {
  const out = await sendingOf(d, forLocalInstall(d, "a1b2c3"), false);
  return markedOut(keptAfter(d, out.draft), out.draft.version, to);
}

describe("which version people have", () => {
  it("is the newest one that went out, and is said only while another one is on screen", async () => {
    let d = await first();
    expect(liveVersion(d)).toBeUndefined();
    d = await publish(d);
    expect(liveVersion(d)?.version).toBe("1.0.1");
    expect(liveLine(d)).toBeUndefined();
    d = await change(d, page({ ...V1, value: "number" }), "Add a value");
    expect(liveLine(d)).toBe("version 1 is published");
    // Made ready but not accepted in Mini: people still have the first.
    const out = await sendingOf(d, forLocalInstall(d, "a1b2c3"), false);
    d = keptAfter(d, out.draft);
    expect(liveVersion(d)?.version).toBe("1.0.1");
    // Until Mini lists it.
    expect(liveVersion(d, "1.0.2")?.version).toBe("1.0.2");
  });

  it("follows a new name alone, which leaves the page as it was", async () => {
    const d = await publish(await first());
    const renamed = await named(d, { name: "Leads", icon: { glyph: "truck" } });
    expect(isOnScreen(d, liveVersion(d) as SentVersion)).toBe(true);
    expect(isOnScreen(renamed, liveVersion(renamed) as SentVersion)).toBe(false);
  });

  it("says what is new in the person's own words, and what goes away after going back", async () => {
    let d = await publish(await first());
    for (const n of [1, 2, 3, 4]) d = await change(d, page(V1, `<p>${n}</p>`), `Change ${n}`);
    expect(sinceLive(d, liveVersion(d) as SentVersion)).toEqual({ way: "new", lines: ["Change 4", "Change 3", "Change 2"], more: 1 });
    d = await publish(d);
    expect(sinceLive(d, liveVersion(d) as SentVersion)).toBeNull();
    const app = undo(d.app as NonNullable<Draft["app"]>);
    expect(sinceLive({ ...d, app }, liveVersion(d) as SentVersion)).toEqual({ way: "back", lines: ["Change 4"], more: 0 });
  });
});

describe("an earlier version", () => {
  it("can be put back after it was undone and written over, as a step that Undo takes back", async () => {
    let d = await publish(await first());
    d = await publish(await change(d, page({ ...V1, value: "number" }), "Add a value"), "shared");
    d = withApp(d, undo(d.app as NonNullable<Draft["app"]>));
    d = await change(d, page(V1, "<p>Other</p>"), "Something else");
    // The chat has another version 2 now, so the published one goes by its day.
    const live = liveVersion(d) as SentVersion;
    expect(sentName(d, live)).toMatch(/^The version of /);
    expect(liveLine(d)).toMatch(/^the version of .* is published$/);
    expect(earlierVersions(d).map((e) => [e.entry.version, e.onScreen])).toEqual([["1.0.2", false], ["1.0.1", false]]);
    const back = await putBack(revive(JSON.parse(JSON.stringify(d)), "focus"), "1.0.2");
    expect(readTables(back.app?.html ?? "").tables[0]?.fields.map((f) => f.name)).toEqual(["company", "phone", "value"]);
    expect(back.app?.turns).toHaveLength(3);
    expect(undo(back.app as NonNullable<Draft["app"]>).html).toBe(d.app?.html);
    // Nothing went out by it, and the id is the one people's records are kept under.
    expect([back.version, back.id]).toEqual([d.version, d.id]);
    expect(isOnScreen(back, live)).toBe(true);
  });

  it("brings its name and icon with it", async () => {
    let d = await publish(await first());
    d = await publish(await named(d, { name: "Deals", icon: { glyph: "truck" } }));
    const back = await putBack(d, "1.0.1");
    expect([back.name, back.icon]).toEqual(["Leads", undefined]);
    expect(back.app?.turns.at(-1)?.naming?.from.name).toBe("Deals");
  });

  it("is kept when the history is cut, and the newest published one is never let go", async () => {
    let d = await publish(await first());
    d = await publish(await change(d, page(V1, "<p>published</p>"), "Second"));
    const sha = liveVersion(d)?.sha as string;
    for (let n = 0; n < MAX_SNAPSHOTS + 5; n += 1) d = await change(d, page(V1, `<p>${n}</p>`), `Change ${n}`);
    expect(d.app?.snapshots[sha]).toContain("published");
    expect(Object.keys(d.app?.snapshots ?? {}).length).toBeLessThanOrEqual(MAX_SNAPSHOTS);
    const big = (c: string) => page(V1, `<p>${c.repeat(90_000)}</p>`);
    let app = keepSource(d.app as NonNullable<Draft["app"]>, [sha], d.app?.snapshots[sha] ?? "");
    for (const c of ["a", "b", "c", "d", "e", "f", "g", "h"]) app = await commit(app, { html: big(c), ask: c, status: "done" });
    expect(app.snapshots[sha]).toContain("published");
    expect(JSON.stringify(app).length).toBeLessThanOrEqual(APP_BUDGET_BYTES);
  });

  it("keeps versions people have before ones nobody took", () => {
    const entry = (n: number, out = false): SentVersion => ({ version: `1.0.${n}`, turn: `t${n}`, ...(out ? { out: ["mini"] } : {}) });
    let list: SentVersion[] = [entry(0, true)];
    for (let n = 1; n < MAX_SENT + 4; n += 1) list = withSent(list, entry(n));
    expect(list).toHaveLength(MAX_SENT);
    expect(list.at(-1)?.version).toBe("1.0.0");
    expect(list[0]?.version).toBe(`1.0.${MAX_SENT + 3}`);
  });
});

describe("what people would stop seeing", () => {
  const lost = (after: string, before = page(V1)) => lossesBetween(before, after).map((l) => l.what);
  it("is nothing when a version only adds", () => {
    expect(lost(page({ ...V1, value: "number" }, "", { visits: { one: "visit", title: "at", fields: { at: "date" } } }))).toEqual([]);
    expect(lost(page({ company: "text!", phone: "long" }))).toEqual([]);
  });
  it("names a field or a list that is gone, or that is read another way", () => {
    expect(lost(page({ company: "text!", mobile: "text" }))).toEqual(["The phone of each lead"]);
    expect(lost(page({ company: "text!", phone: "number" }))).toEqual(["The phone of each lead where it is not a number"]);
    expect(lost(`<script type="application/json" data-mini-tables>{"deals":{"one":"deal","title":"company","fields":{"company":"text"}}}</script>`)).toEqual(["The list of leads"]);
  });
  it("names a choice that can no longer be chosen, and a link that points elsewhere", () => {
    const before = page({ company: "text!", stage: "choice: New | Talking | Won", owner: "link: people" }, "", { people: { one: "person", title: "name", fields: { name: "text!" } }, teams: { one: "team", title: "name", fields: { name: "text!" } } });
    const after = before.replace("New | Talking | Won", "New | Won | Lost").replace("link: people", "link: teams");
    expect(lost(after, before)).toEqual(["The stage of each lead where it says “Talking”, which can no longer be chosen", "The owner of each lead: it now points at another list"]);
  });
  it("names what the app kept under a name of its own", () => {
    const with_ = (k: string) => `<script>localStorage.setItem("app:${k}", "1"); localStorage.getItem("app:seeded");</script>`;
    expect(lost(with_("other"), with_("monthly-budget"))).toEqual(["What it kept as “monthly budget”"]);
  });
  it("compares with the version people have, and asks Builder to keep it in words it can act on", async () => {
    const d = await change(await publish(await first()), page({ company: "text!" }), "Drop the phone");
    const losses = lossesIn(d, liveVersion(d));
    expect(losses).toHaveLength(1);
    expect(keepAsk(losses)).toContain('Keep the field "phone" of "leads" in the tables as it was');
    expect(lossesIn(d, undefined)).toEqual([]);
  });
});

describe("files of records", () => {
  const old = (n: number) => (Date.now() - 5 * 86_400_000 + n).toString(36);
  const sweep = async (tables: ReturnType<typeof readTables>["tables"], rows: Record<string, unknown>[], keys: string[]) => {
    const gone: string[] = [];
    const cap = async (_c: string, op: string, args: Record<string, unknown>) => {
      if (op === "list") return { keys: keys.filter((k) => k.startsWith(String(args.prefix))) };
      if (op === "deleteMany") gone.push(...(args.keys as string[]));
      return {};
    };
    await fileKeeper({ cap } as never, "fl:", FILE_LIMITS, () => "x", {} as never).sweep(tables, () => rows as never, Date.now());
    return gone;
  };
  const tables = (fields: Record<string, string>) => readTables(page({ company: "text!", ...fields })).tables;
  it("stay when a new version no longer has the field that held them", async () => {
    const [a, b, c] = [old(1), old(2), old(3)];
    const rows = [{ id: "r1", company: "Acme", photo: { id: a }, receipt: { id: b } }];
    expect(await sweep(tables({ photo: "file" }), rows, [`fl:${a}:0`, `fl:${b}:0`, `fl:${c}:0`, "tb:leads:r1"])).toEqual([`fl:${c}:0`]);
    expect(await sweep(tables({ photo: "files" }), [{ id: "r1", photo: [{ id: a }, { id: b }] }, { id: "r2", photo: [] }], [`fl:${a}:0`, `fl:${b}:0`, `fl:${c}:0`])).toEqual([`fl:${c}:0`]);
  });
  it("stay when a new version no longer has the list they are in", async () => {
    const a = old(1);
    expect(await sweep(tables({ photo: "file" }), [], [`fl:${a}:0`, "tb:claims:r1"])).toEqual([]);
  });
});
