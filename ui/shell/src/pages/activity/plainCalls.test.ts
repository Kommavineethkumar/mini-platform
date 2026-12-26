import { describe, expect, it } from "vitest";
import { CAPABILITY_IDS } from "@mini/types/capabilities";
import { eventLine, finds } from "./logic";
import { plainCall } from "./plainCalls";

const line = (id: string, more: object = {}) => eventLine({ kind: "capability.call", actor: { kind: "external", name: "Tester" }, appId: "dev.mini.notes", action: `cap:${id}`, summary: `Tester used ${id}`, result: "ok", ...more } as never, { "dev.mini.notes": "Notes" });

describe("a call in plain words", () => {
  it("says what was done, and in which app", () => {
    expect(line("storage.kv.getMany")).toBe("Read what Notes had saved");
    expect(line("storage.kv.deleteMany")).toBe("Removed something Notes had saved");
    expect(line("host.fs.read")).toBe("Read a file");
    expect(line("web.data.changed")).toBe("Used data from a website");
  });
  it("says a call that did not work as an attempt", () => {
    expect(line("host.fs.write", { result: "error" })).toBe("Tried to write to a file");
    expect(line("host.webview.create", { result: "denied" })).toBe("Tried to use a web page");
  });
  it("does not say something was saved when the call may not have saved it", () => {
    expect(line("storage.kv.compareExchange")).toBe("Used what Notes had saved");
  });
  it("leaves a line it does not know, or that says more, as the log has it", () => {
    expect(line("acme.thing.go")).toBe("Used acme.thing.go");
    expect(line("host.fs.read", { summary: "Read notes.md for you" })).toBe("Read notes.md for you");
    expect(plainCall("cap:constructor.go", "Notes", true)).toBeUndefined();
    expect(plainCall(undefined, undefined, true)).toBeUndefined();
  });
  it("has words for everything Mini can be asked for, in both forms, with no dotted name", () => {
    for (const id of CAPABILITY_IDS) for (const worked of [true, false]) {
      const words = plainCall(`cap:${id}.anything`, "Notes", worked);
      expect(words, id).toMatch(worked ? /^[A-Z][^{}.]+$/ : /^Tried to [a-z][^{}.]+$/);
    }
  });
  it("says a background line of an app's log without the word for how it runs", () => {
    expect(line("x", { kind: "worker.log", summary: "Notes worker logged 2 lines" })).toBe("Notes wrote 2 lines to its log");
  });
  it("is found by its plain words and by the log's own", () => {
    const e = { id: "1", at: 1, kind: "capability.call", actor: { kind: "external", name: "Tester" }, appId: "dev.mini.notes", action: "cap:storage.kv.getMany", summary: "Tester used storage.kv.getMany", result: "ok", detail: {} } as never;
    expect(finds(e, "What Notes had saved ")).toBe(true);
    expect(finds(e, "storage.kv")).toBe(true);
    expect(finds(e, "a terminal")).toBe(false);
  });
  it("keeps an app's name as it is written", () => {
    expect(plainCall("cap:storage.kv.get", "Cash $& Co", true)).toBe("Read what Cash $& Co had saved");
  });
});
