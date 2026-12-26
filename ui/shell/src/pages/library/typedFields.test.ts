// Flow SET-34 (labs.typedfields): a JSON setting and a number's range in an app's settings form.
import { describe, expect, it } from "vitest";
import type { SettingDef } from "@mini/types";
import { buildSettings, initialValues } from "./logic";
import { JSON_MAX_BYTES, jsonError, numberRange, rangeHint, typedBuildSettings, typedInitialValues } from "./typedFields";

const autosave: SettingDef = { key: "autosave", type: "number", title: "Autosave seconds", min: 2, max: 60, default: 10 };
const templates: SettingDef = { key: "templates", type: "json", title: "Templates" };

describe("the range hint", () => {
  it("says both bounds, or the one there is", () => {
    expect(rangeHint(autosave)).toBe("2 to 60");
    expect(rangeHint({ ...autosave, max: undefined })).toBe("2 or more");
    expect(rangeHint({ ...autosave, min: undefined })).toBe("60 or less");
  });
  it("is absent without bounds, for bounds the wrong way round, and on other types", () => {
    expect(rangeHint({ key: "n", type: "number", title: "N" })).toBeUndefined();
    expect(numberRange({ ...autosave, min: 70 })).toBeNull();
    expect(numberRange({ ...autosave, min: "2" as never, max: Number.NaN })).toBeNull();
    expect(rangeHint({ ...autosave, type: "string" })).toBeUndefined();
  });
});

describe("a JSON setting", () => {
  it("says what is wrong with the text, and nothing for good or empty text", () => {
    expect(jsonError('{"weekly":true}')).toBeUndefined();
    expect(jsonError("   ")).toBeUndefined();
    expect(jsonError('{"weekly":true,}')).toMatch(/^Not valid JSON: /);
  });
  it("shows its saved value, or its default, as JSON text", () => {
    expect(typedInitialValues([templates], { templates: { weekly: true } }).templates).toBe('{\n  "weekly": true\n}');
    expect(typedInitialValues([{ ...templates, default: [1] }], {}).templates).toBe("[\n  1\n]");
    expect(typedInitialValues([templates], {}).templates).toBe("");
  });
  it("saves what the text parses to, and refuses text that does not parse", () => {
    expect(typedBuildSettings([templates], { templates: '{"weekly":true}' })).toEqual({ payload: { templates: { weekly: true } }, errors: {} });
    const bad = typedBuildSettings([templates], { templates: "{weekly}" });
    expect(bad.payload).toEqual({});
    expect(bad.errors.templates).toMatch(/^Not valid JSON: /);
  });
  it("goes back to the app's own default when the box is emptied: null is how the host unsets a setting", () => {
    expect(typedBuildSettings([templates], { templates: "" })).toEqual({ payload: { templates: null }, errors: {} });
    expect(typedBuildSettings([{ ...templates, default: [1] }], { templates: "  " }).payload).toEqual({ templates: null });
  });
  it("is refused over the host's 64 KB, counted without the spaces it was typed with", () => {
    const fits = JSON.stringify("x".repeat(JSON_MAX_BYTES - 2));
    expect(jsonError(`   ${fits}\n\n`)).toBeUndefined();
    expect(typedBuildSettings([templates], { templates: JSON.stringify("x".repeat(JSON_MAX_BYTES - 1)) })).toEqual({ payload: {}, errors: { templates: "Too large: 64 KB at most." } });
    expect(jsonError(JSON.stringify("é".repeat(JSON_MAX_BYTES / 2)))).toBe("Too large: 64 KB at most.");
  });
  it("is never sent by the form without the lab, so Save can't put text over it", () => {
    const saved = { templates: { weekly: true }, autosave: 10 };
    expect(buildSettings([templates, autosave], initialValues([templates, autosave], saved))).toEqual({ payload: { autosave: 10 }, errors: {} });
  });
});

describe("a number with a range", () => {
  it("is saved inside it and refused outside it", () => {
    expect(typedBuildSettings([autosave], { autosave: "10" })).toEqual({ payload: { autosave: 10 }, errors: {} });
    expect(typedBuildSettings([autosave], { autosave: "60" }).payload).toEqual({ autosave: 60 });
    expect(typedBuildSettings([autosave], { autosave: "90" })).toEqual({ payload: {}, errors: { autosave: "Enter a number from 2 to 60." } });
    expect(typedBuildSettings([{ ...autosave, max: undefined }], { autosave: "1" }).errors.autosave).toBe("Enter 2 or more.");
  });
  it("keeps the form's own number error", () => {
    expect(typedBuildSettings([autosave], { autosave: "ten" }).errors.autosave).toBe("Enter a number.");
  });
});
