// @vitest-environment happy-dom
// A ready-made app opened at one of its records from Mini's search or its widget (mini.onOpen, core/ready/app.txt), as it ships.
import { expect, it, vi } from "vitest";
import { withApp } from "../src/core/app/history";
import { draftOf } from "../src/core/blueprints";
import { composeApp } from "../src/core/ready/compose";
import { SPECS } from "../src/core/ready/specs";
import { office } from "./office";

const wait = (what: () => void) => vi.waitFor(what, { timeout: 4000, interval: 10 });

it("shows the page of the record, or of the one it belongs to where it has none of its own", async () => {
  const spec = SPECS.find((s) => s.id === "desk") as (typeof SPECS)[number];
  const { html } = composeApp(spec);
  const rec = (id: string, fields: object) => ({ id, createdAt: 1, updatedAt: 1, ...fields });
  const d = { ...withApp(draftOf("focus"), { html, header: { name: "Desk", description: "Desk.", icon: "list", permissions: [] }, turns: [], head: -1, snapshots: {} }), name: "Desk" };
  const p = office(d).person("Me", "member", { team: false, kv: [["tb:requests:r1", rec("r1", { request: "Door lock sticks", status: "New" })], ["tb:notes:n1", rec("n1", { text: "Rang them", request: "r1" })], ["tb:notes:n2", rec("n2", { text: "Lost", request: "gone" })]] });
  const at = (table: string, record: string) => p.send({ type: "command", name: "view.params", args: { table, record } });
  const page = () => (p.el("#record").hidden ? "" : p.el("#record-name").textContent), form = () => p.el("#editor").hasAttribute("open");
  await wait(() => expect(p.el("#open-list").textContent).toContain("Door lock sticks"));
  expect(page()).toBe("");
  at("requests", "r1");
  await wait(() => expect(page()).toBe("Door lock sticks"));
  p.el("#back").click();
  await wait(() => expect(page()).toBe(""));
  // A note is read on the page of its request, not in the form that changes or removes it.
  at("notes", "n1");
  await wait(() => expect(page()).toBe("Door lock sticks"));
  expect(p.el("#notes-list").textContent).toContain("Rang them");
  expect(form()).toBe(false);
  p.el("#back").click();
  await wait(() => expect(page()).toBe(""));
  // What it belonged to is gone: the note itself is all there is to show.
  at("notes", "n2");
  await wait(() => expect(form()).toBe(true));
});

// Two people away at the same time: one removes an item, the other lends it out. The loan arrives with nothing to take its name from.
it("says that what a record is named after was removed, instead of calling it untitled", async () => {
  const { html } = composeApp(SPECS.find((s) => s.id === "equipment") as (typeof SPECS)[number]);
  const d = { ...withApp(draftOf("focus"), { html, header: { name: "Equipment log", description: "Loans.", icon: "list", permissions: [] }, turns: [], head: -1, snapshots: {} }), name: "Equipment log" };
  const p = office(d).person("Me", "member", { team: false, kv: [["tb:loans:l1", { id: "l1", createdAt: 1, updatedAt: 1, item: "gone", who: "Omar", due: "2099-01-04" }]] });
  await wait(() => expect(p.el("main").textContent).toContain("Omar"));
  expect(p.el("main").textContent).toContain("Removed item");
  expect(p.el("main").textContent).not.toContain("Untitled");
});

it("shows a note with its headings and lists, a press beside its links opens it, and a new one has the buttons to write it", async () => {
  const { html } = composeApp(SPECS.find((s) => s.id === "desk") as (typeof SPECS)[number]);
  const d = { ...withApp(draftOf("focus"), { html, header: { name: "Desk", description: "Desk.", icon: "list", permissions: [] }, turns: [], head: -1, snapshots: {} }), name: "Desk" };
  const rec = (id: string, fields: object) => ({ id, createdAt: 1, updatedAt: 1, ...fields });
  const p = office(d).person("Me", "member", { team: false, kv: [["tb:requests:r1", rec("r1", { request: "Door lock sticks", status: "New" })], ["tb:notes:n1", rec("n1", { text: "## Rang them\n- see https://example.com/lock", request: "r1" })]] });
  await wait(() => expect(p.el("#open-list").textContent).toContain("Door lock sticks"));
  p.send({ type: "command", name: "view.params", args: { table: "requests", record: "r1" } });
  await wait(() => expect(p.el("#notes-list h4").textContent).toBe("Rang them"));
  expect(p.el("#notes-list li li, #notes-list ul ul li").textContent).toBe("see https://example.com/lock");
  // The link is not inside the button, which says what it changes.
  expect(p.el("#notes-list button a")).toBeNull();
  expect(p.el("#notes-list button.open").getAttribute("aria-label")).toContain("Change: Rang them");
  expect(p.el("#note-form .mini-bar button").getAttribute("aria-label")).toBe("Heading");
  p.el("#notes-list button.open").click();
  await wait(() => expect(p.el("#editor").hasAttribute("open")).toBe(true));
});

it("draws the longer text of every ready-made page with its headings, lists and links", () => {
  const plain: string[] = [];
  for (const [at, page] of Object.entries(import.meta.glob<string>("../src/core/ready/pages/*.html", { eager: true, query: "?raw", import: "default" }))) {
    const kinds = new Map<string, Set<string>>();
    for (const [, field, kind] of page.matchAll(/"(\w+)":"(text|long|number|date|yesno)!?"/g)) kinds.set(field, (kinds.get(field) ?? new Set()).add(kind));
    // A name that is short in another table of the same page can't be told apart here.
    const long = [...kinds].filter(([, k]) => k.size === 1 && k.has("long")).map(([field]) => field);
    if (!long.length) continue;
    for (const [found] of page.matchAll(new RegExp(`make\\("p", "[^"]*", \\w+\\.(?:${long.join("|")})\\)|textContent = \\w+\\.(?:${long.join("|")});`, "g"))) plain.push(`${at.split("/").pop()}: ${found}`);
  }
  expect(plain).toEqual([]);
});
