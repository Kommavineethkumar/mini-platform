// @vitest-environment happy-dom
// "How they are linked" in Mini's Records window (core/app/tiesPanel.ts), in the page Builder ships: what belongs to what, what
// happens to the rest when one goes, and links to what is gone. docs/design/builder-app-ties.md
import { describe, expect, it, vi } from "vitest";
import { withApp } from "../src/core/app/history";
import { draftOf } from "../src/core/blueprints";
import type { AppDraft, Draft } from "../src/core/types";
import { office } from "./office";

const TABLES = {
  clients: { one: "client", title: "name", fields: { name: "text!", partOf: "link: clients" } },
  jobs: { one: "job", title: "name", fields: { name: "text!", client: "link: clients", keeper: "link: people", supplier: "record: supplier" } },
  visits: { one: "visit", title: "what", fields: { what: "text!", job: "link!: jobs", client: "link!: clients" } },
  people: { one: "person", many: "people", title: "name", fields: { name: "text!" } },
  notes: { one: "note", title: "text", fields: { text: "text!" } },
};
const page = (tables: object) => `<!doctype html><html><head><title>Rounds</title></head><body><main class="page"><p id="n"></p></main><script type="application/json" data-mini-tables>${JSON.stringify(tables)}</script><script>
const all = ${JSON.stringify(Object.keys(tables))}.map((n) => mini.table(n));
const draw = () => { document.getElementById("n").textContent = all.map((t) => t.all().length).join(","); };
all.forEach((t) => t.onChange(draw)); draw(); window.kept = all; document.body.setAttribute("data-started", "");
</script></body></html>`;
const draft = (tables: object): Draft => {
  const app: AppDraft = { html: page(tables), header: { name: "Rounds", description: "Rounds.", icon: "list", permissions: [] }, turns: [], head: -1, snapshots: {} };
  return { ...withApp(draftOf("focus"), app), name: "Rounds" };
};
const wait = (what: () => void) => vi.waitFor(what, { timeout: 4000, interval: 10 });
const rec = (table: string, id: string, v: object): [string, unknown] => [`tb:${table}:${id}`, { id, createdAt: 1, updatedAt: 1, ...v }];
const SEED = [
  rec("clients", "c1", { name: "Harbor", partOf: null }), rec("clients", "c2", { name: "Pine", partOf: "c1" }), rec("clients", "c3", { name: "Quiet Cove", partOf: null }),
  rec("jobs", "j1", { name: "Roof", client: "c1", keeper: "p1", supplier: null }), rec("jobs", "j2", { name: "Gate", client: "gone", keeper: "p1", supplier: null }), rec("jobs", "j3", { name: "Path", client: null, keeper: null, supplier: null }),
  rec("visits", "v1", { what: "Look", job: "j1", client: "c1" }), rec("visits", "v2", { what: "Lost", job: "nowhere", client: "c1" }),
  rec("people", "p1", { name: "Ann" }), rec("notes", "n1", { text: "Hello" }),
];

async function open(tables: object = TABLES, kv = SEED) {
  const p = office(draft(tables)).person("Me", "member", { team: false, kv });
  await wait(() => expect(p.el("[data-started]")).toBeTruthy());
  const shadow = (s: string) => p.el(s)?.shadowRoot as unknown as ShadowRoot;
  await wait(() => expect(shadow("[data-mini-records]")?.querySelector("button")).toBeTruthy());
  (shadow("[data-mini-records]").querySelector("button") as HTMLButtonElement).click();
  await wait(() => expect(shadow("[data-mini-records-window]")?.querySelector("dialog[open]")).toBeTruthy());
  const dialog = () => shadow("[data-mini-records-window]").querySelector("dialog") as HTMLDialogElement;
  const button = (label: string) => [...dialog().querySelectorAll("button")].find((b) => b.textContent === label || b.getAttribute("aria-label") === label);
  const h = {
    p, dialog, button,
    title: () => dialog().querySelector("h2")?.textContent,
    press: async (label: string) => { await wait(() => expect(button(label), `${label} in ${dialog().textContent}`).toBeTruthy()); (button(label) as HTMLButtonElement).click(); },
    /** What the screen says of one table, a line each. */
    of: (many: string) => {
      const at = [...dialog().querySelectorAll("section")].find((s) => s.querySelector("h3")?.textContent?.startsWith(`${many} (`));
      return at ? [...at.querySelectorAll("h3,dt,dd>div,p")].map((e) => e.textContent) : null;
    },
    stored: (table: string, id: string) => p.kv.get(`tb:${table}:${id}`) as Record<string, unknown> | undefined,
  };
  return h;
}

describe("how the records of a made app are linked", () => {
  it("says what belongs to what and what one takes with it", async () => {
    const h = await open();
    await h.press("How they are linked");
    await wait(() => expect(h.title()).toBe("How they are linked"));
    expect(h.of("Clients")).toEqual([
      "Clients (3)", "Belongs to", "Another client (Part of)", "Has", "Clients (1)", "Jobs (2)", "Visits (2)",
      "When one is removed", "Visits can’t be without one. While it has any, it stays, or they go with it.", "Clients stay, with “Part of” empty.", "Jobs stay, with “Client” empty.",
      "Nothing is linked to 2 of them.",
    ]);
    expect(h.of("Visits")).toEqual(["Visits (2)", "Belongs to", "Job, always", "Client, always", "When one is removed", "Nothing else changes.", "“Job” of 1 visit names one that is gone."]);
    expect(h.of("Jobs")?.slice(0, 5)).toEqual(["Jobs (3)", "Belongs to", "Client", "Person (Keeper)", "Supplier, kept in another app"]);
    // A table that nothing leads to or from is not in it.
    expect(h.of("Notes")).toBeNull();
    // One that must name a record cannot be emptied here.
    expect(h.button("Empty “Job” in 1 visit")).toBeUndefined();
  });

  it("shows the ones whose link leads nowhere, empties it, and takes that back", async () => {
    const h = await open();
    await h.press("How they are linked");
    await h.press("Show them: “Client” of 1 job names one that is gone.");
    await wait(() => expect(h.dialog().textContent).toContain("Gate"));
    expect(h.dialog().textContent).not.toContain("Roof");
    await h.press("Back");
    await wait(() => expect(h.title()).toBe("How they are linked"));
    await h.press("Empty “Client” in 1 job");
    await wait(() => expect(h.stored("jobs", "j2")?.client).toBeNull());
    await wait(() => expect(h.dialog().textContent).toContain("“Client” is now empty in 1 job."));
    expect(h.of("Jobs")?.some((s) => s?.includes("is gone"))).toBe(false);
    expect(h.stored("jobs", "j1")?.client).toBe("c1");
    await h.press("Undo");
    await wait(() => expect(h.stored("jobs", "j2")?.client).toBe("gone"));
  });

  it("follows what changes while it is up", async () => {
    const h = await open();
    await h.press("How they are linked");
    (h.p.win as unknown as { kept: { remove(id: string): void }[] }).kept[0]?.remove("c1");
    await wait(() => expect(h.of("Jobs")).toContain("“Client” of 2 jobs names one that is gone."));
  });

  it("is not offered in an app where nothing names anything", async () => {
    const h = await open({ people: TABLES.people, notes: TABLES.notes }, SEED.filter(([k]) => /people|notes/.test(k)));
    await wait(() => expect(h.button("Open the table")).toBeTruthy());
    expect(h.button("How they are linked")).toBeUndefined();
  });
});
