import { expect, it } from "vitest";
import { ideasFor } from "../src/core/ideas";

const field = (attrs: string) => `<input placeholder="Filter" ${attrs}>`;
const button = (attrs: string) => `<button ${attrs}><svg></svg></button>`;
const has = (html: string, id: "field-labels" | "icon-names") => ideasFor(html).some((idea) => idea.id === id);

it("does not mistake data attributes or their quoted text for a field or icon name", () => {
  expect(has(field('data-aria-label="Filter"'), "field-labels")).toBe(true);
  expect(has(field(`data-note="draft aria-label='Filter'"`), "field-labels")).toBe(true);
  expect(has(button('data-title="Add entry"'), "icon-names")).toBe(true);
  expect(has(button(`data-note="draft title='Add entry'"`), "icon-names")).toBe(true);
});

it("keeps a suggestion for an empty actual label or title", () => {
  expect(has(field('aria-label=""'), "field-labels")).toBe(true);
  expect(has(field("aria-labelledby='   '"), "field-labels")).toBe(true);
  expect(has(button('title="  "'), "icon-names")).toBe(true);
  expect(has(button("aria-label=''"), "icon-names")).toBe(true);
});

it("leaves out the naming idea for nonempty actual name attributes", () => {
  expect(has(field('aria-label="Filter"'), "field-labels")).toBe(false);
  expect(has(field("aria-label=Filter"), "field-labels")).toBe(false);
  expect(has(field('aria-labelledby="filter-name"'), "field-labels")).toBe(false);
  expect(has(button('aria-label="Add entry"'), "icon-names")).toBe(false);
  expect(has(button("title='Add entry'"), "icon-names")).toBe(false);
});

it("still suggests a name with only placeholder text or a conventional field name", () => {
  expect(has(field(""), "field-labels")).toBe(true);
  expect(has(field('name="filter"'), "field-labels")).toBe(true);
  expect(has(button(""), "icon-names")).toBe(true);
});
