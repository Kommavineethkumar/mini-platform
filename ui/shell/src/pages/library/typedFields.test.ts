// Flow SET-34 (labs.typedfields): a JSON setting and a number's range in an app's settings form.
import { describe, expect, it } from "vitest";
import type { SettingDef } from "@mini/types";
import { jsonError, numberRange, rangeHint, typedBuildSettings, typedInitialValues, type TypedDef } from "./typedFields";

const autosave = { key: "autosave", type: "number", title: "Autosave seconds", min: 2, max: 60, default: 10 } as TypedDef;
const templates = { key: "templates", type: "json", title: "Templates" } as TypedDef;

describe("the range hint", () => {
  it("says both bounds, or the one there is", () => {
    expect(rangeHint(autosave)).toBe("2 to 60");
    expect(rangeHint({ ...autosave, max: undefined })).toBe("2 or more");
    expect(rangeHint({ ...autosave, min: undefined })).toBe("60 or less");
  });
  it("is absent without bounds, for bounds the wrong way round, and on other types", () => {
    expect(rangeHint({ key: "n", type: "number", title: "N" } as SettingDef)).toBeUndefined();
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

  it("distinguishes a reset from literal null and preserves nested null", () => {
    const withDefault = { ...templates, default: { weekly: true } };
    for (const def of [templates, withDefault]) {
      expect(typedBuildSettings([def], { templates: "  " })).toEqual({ payload: { templates: null }, errors: {} });
    }
    const rawNull = typedBuildSettings([withDefault], { templates: " null " });
    expect(rawNull.payload).toEqual({});
    expect(rawNull.errors.templates).toBe("This setting cannot store JSON null. Leave it blank to reset.");
    expect(typedBuildSettings([templates], { templates: '{"weekly":null}' })).toEqual({ payload: { templates: { weekly: null } }, errors: {} });
  });

  it("will not turn an overflowing JSON number into a reset or nested null", () => {
    for (const text of ["1e999", '{"weekly":-1e999}', '[{"weekly":1e999}]']) {
      expect(typedBuildSettings([templates], { templates: text })).toEqual({
        payload: {},
        errors: { templates: "A JSON number is outside the supported range." },
      });
    }
    expect(typedBuildSettings([templates], { templates: "1e300" }).payload).toEqual({ templates: 1e300 });
    expect(jsonError("\u00a0{}\u00a0")).toMatch(/^Not valid JSON: /);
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
