import { describe, expect, it } from "vitest";
import { copiedSaid, formWithTag, namesInSight, oneEach, taggedSaid } from "../src/ui/several";
import { formOf, tidyForm } from "../src/ui/PersonFields";
import { contact, draft } from "./fake-ctx";

const who = (name: string, emails: string[], phones: string[] = []) => contact(name, name, { emails: emails.map((value) => ({ value })), phones: phones.map((value) => ({ value })) });

describe("what is copied", () => {
  it("takes one address per person, fit for a To line, and counts who has none", () => {
    const some = [who("Asha", ["asha at home", "asha@example.com", "asha@work.example"]), who("Ben", ["ben@example.com"]), who("Bea", ["Ben@Example.com"]), who("Mei", ["mei, chen@example.com"]), who("Zoe", [])];
    expect(oneEach(some, "email")).toEqual({ values: ["asha@example.com", "ben@example.com"], none: 2 });
  });
  it("takes one phone number per person, as it was typed", () => {
    expect(oneEach([who("Asha", [], ["+91 98400 12345", "1"]), who("Ben", [], ["098400 12345"]), who("Mei", [], ["call the desk"]), who("Zoe", [])], "phone")).toEqual({ values: ["+91 98400 12345", "call the desk"], none: 1 });
  });
  it("says it in plain words", () => {
    expect(copiedSaid("email", 3, 1)).toBe("Copied 3 email addresses. 1 person has no email address.");
    expect(copiedSaid("email", 1, 0)).toBe("Copied 1 email address");
    expect(copiedSaid("phone", 2, 4)).toBe("Copied 2 phone numbers. 4 people have no phone number.");
  });
});

it("names a few and counts the rest, never one alone", () => {
  expect(namesInSight(["a", "b", "c", "d"], 3)).toEqual({ names: ["a", "b", "c", "d"], more: 0 });
  expect(namesInSight(["a", "b", "c", "d", "e"], 3)).toEqual({ names: ["a", "b", "c"], more: 2 });
});

it("says what a tag did, and why it did not reach someone", () => {
  expect(taggedSaid("work", true, { changed: 3, same: 0, full: 0 })).toBe("Added “work” to 3 people");
  expect(taggedSaid("work", true, { changed: 1, same: 2, full: 1 })).toBe("Added “work” to 1 person. 2 people had it already. 1 person has no room for another tag.");
  expect(taggedSaid("work", true, { changed: 0, same: 2, full: 0 })).toBe("Everyone selected has “work” already");
  expect(taggedSaid("work", true, { changed: 0, same: 0, full: 2 })).toBe("Not added. 2 people have no room for another tag.");
  expect(taggedSaid("work", false, { changed: 2, same: 1, full: 0 })).toBe("Took “work” off 2 people");
});

it("keeps the tags of a card that is being edited in step", () => {
  const form = formOf(draft("Asha", { tags: ["Work"] }));
  expect(formWithTag(form, "work", true)).toBe(form);
  expect(tidyForm(formWithTag(form, "choir", true)).tags).toEqual(["Work", "choir"]);
  expect(tidyForm(formWithTag(form, "work", false)).tags).toEqual([]);
});
