// A button or a page deleted in another Remote while its form was open here.
import { describe, expect, it } from "vitest";
import { addPage, buttonOf, editButton, editPage, emptyDoc, openStep, pageOf } from "../src/pages/model";
import { NOTES } from "./fixtures";

describe("a button or a page that was deleted while its form was open", () => {
  const button = buttonOf([openStep(NOTES)]), page = pageOf("Mine", { buttons: [button] }), doc = addPage(page)(emptyDoc());
  it("is said to be gone, so the form stays open with what was typed", () => {
    expect(() => editButton(page.id, { ...button, id: "b_gone" })(doc)).toThrow("That button is not there any more");
    expect(() => editButton("p_gone", button)(doc)).toThrow("That page is not there any more");
    expect(() => editPage("p_gone", { name: "New", icon: "grid", tone: "blue" })(doc)).toThrow("That page is not there any more");
    expect(editButton(page.id, { ...button, label: "Changed" })(doc).pages[0].buttons[0].label).toBe("Changed");
  });
});
