// Why a change came to nothing, in everyday words: never the parser's own ("no html document", "SEARCH/REPLACE").
import { describe, expect, it } from "vitest";
import { failedWords } from "../src/core/app/failedWords";
import { parseReply } from "../src/core/app/format";

describe("failedWords", () => {
  it("says a reply that could not be used plainly, and that the app is as it was", () => {
    for (const reply of ["I can't do that.", "<!doctype html><html><body>", "<<<<<<< SEARCH\na\n=======\nb"]) {
      const parsed = parseReply(reply);
      if (parsed.kind !== "error") throw new Error("expected an error");
      const words = failedWords({ code: `format.${parsed.code}`, message: parsed.detail }, true);
      expect(words).not.toMatch(/html|SEARCH|REPLACE|JSON|edit/i);
      expect(words).toMatch(/Your app is unchanged\.$/);
    }
    expect(failedWords({ code: "edit.not-found", message: "Edit 1 did not match the app." }, true)).toBe("The AI model lost track of where to make the change. Your app is unchanged.");
  });
  it("speaks of no app before there is one, and keeps the server's own words", () => {
    expect(failedWords({ code: "format.no-html", message: "x" }, false)).toBe("The AI model answered with something Builder can't use.");
    expect(failedWords(undefined, false)).toBe("Nothing came back that could be used.");
    expect(failedWords({ code: "upstream_error", message: "The model server is out of memory." }, true)).toBe("The model server is out of memory.");
  });
  it("says what a check found without its code names", () => {
    expect(failedWords({ code: "use.unknown", message: 'mini.use("notes.x.v1") is not something this app may read.' }, true)).toBe("The app asks another app for something it can't have.");
  });
  it("says that an app is full, not how many KB", () => {
    expect(failedWords({ code: "html.size", message: "The app is too large (170 KB). Keep it under 160 KB." }, true)).toBe("This change needs more room than one app has. Ask for a smaller change, or take out something you no longer use. Your app is unchanged.");
  });
});
