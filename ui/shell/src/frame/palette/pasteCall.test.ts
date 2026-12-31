// Copy as call the other way round (labs.copycall): reading a pasted `mini call` line, and keeping secrets out of copied lines.
import { describe, expect, it } from "vitest";
import { schemaToFields } from "../../state/schema";
import { callLine, controlCallLine, isSecretKey, looksSecret, scrubSecrets } from "./call";
import { isPastedRow, MAX_CALL_LINE, parseCallLine, pastedValues, shellWords } from "./pasteCall";

const SCHEMA = { type: "object", properties: { title: { type: "string" }, pinned: { type: "boolean" }, size: { type: "integer" }, tone: { enum: ["warm", "cool"] } }, required: ["title", "size"] };
const fields = schemaToFields(SCHEMA);

describe("parseCallLine", () => {
  it("is null for anything that is not a mini call line", () => {
    expect(parseCallLine("create note")).toBeNull();
    expect(parseCallLine("mini")).toBeNull();
    expect(parseCallLine("mini callers")).toBeNull();
  });

  it("reads the action and its JSON input, with shell quotes and a copied prompt", () => {
    expect(parseCallLine(`mini call notes.create.v2 '{"title":"it'\\''s","size":3}'`)).toEqual({ actionId: "notes.create.v2", input: { title: "it's", size: 3 }, ignored: [] });
    expect(parseCallLine(`$ mini call notes.create.v2 "{\\"title\\":\\"a\\"}"`)?.input).toEqual({ title: "a" });
    expect(parseCallLine("mini call notes.list.v1")).toEqual({ actionId: "notes.list.v1", input: {}, ignored: [] });
  });

  it("round-trips a line Mini copied: placeholders read as unfilled", () => {
    const line = callLine({ id: "notes.create.v2" }, fields);
    const call = parseCallLine(line);
    expect(call?.error).toBeUndefined();
    expect(call?.input).toEqual({ title: "<title>", size: null });
    const { values, unfilled } = pastedValues(fields, call?.input ?? {});
    expect(values.title).toBe("");
    expect(values.size).toBe("");
    expect(unfilled).toEqual(["title", "size"]);
  });

  it("notes --as-agent and options it does not use", () => {
    const call = parseCallLine(`mini call a.b.v1 '{}' --as-agent Scout --no-wait`);
    expect(call?.asAgent).toBe("Scout");
    expect(call?.ignored).toEqual(["--no-wait"]);
    expect(parseCallLine("mini call a.b.v1 --as-agent=Scout")?.asAgent).toBe("Scout");
  });

  it("refuses a line that chains, pipes or substitutes, outside quotes", () => {
    for (const bad of ["mini call a.b.v1; rm -rf ~", "mini call a.b.v1 | sh", "mini call a.b.v1 && echo hi", "mini call a.b.v1 > out", `mini call a.b.v1 "$(whoami)"`, "mini call a.b.v1 `id`"]) {
      expect(parseCallLine(bad)?.error, bad).toMatch(/more than one thing/);
    }
    // The same characters inside the quoted JSON are just text.
    expect(parseCallLine(`mini call a.b.v1 '{"title":"a; b | c > d"}'`)?.input).toEqual({ title: "a; b | c > d" });
  });

  it("explains a line it cannot use", () => {
    expect(parseCallLine("mini call")?.error).toMatch(/does not name an action/);
    expect(parseCallLine(`mini call a.b.v1 '{"x":`)?.error).toMatch(/never closed/);
    expect(parseCallLine(`mini call a.b.v1 '{"x":'`)?.error).toMatch(/not valid JSON/);
    expect(parseCallLine(`mini call a.b.v1 '[1,2]'`)?.error).toMatch(/not a JSON object/);
    expect(parseCallLine(`mini call a.b.v1 '{}' '{}'`)?.error).toMatch(/more than one input/);
  });

  it("reads a long line of angle brackets quickly, and refuses one too long to be a call", () => {
    const started = performance.now();
    expect(parseCallLine(`mini call a.b '{"t": ${"<".repeat(12_000)}}'`)?.error).toBe("This line's input is not valid JSON.");
    expect(performance.now() - started).toBeLessThan(200);
    expect(parseCallLine(`mini call a.b '{"t":"${"x".repeat(MAX_CALL_LINE)}"}'`)?.error).toBe("This line is too long for Mini to read as a mini call.");
    expect(parseCallLine(`mini call a.b '{"n": <count>, "k": <a|b>}'`)?.input).toEqual({ n: null, k: null });
  });

  it("splits words as a shell would", () => {
    expect(shellWords(`a 'b c' "d\\"e" f\\ g`)?.words).toEqual(["a", "b c", 'd"e', "f g"]);
    expect(shellWords("a \\\n b")?.words).toEqual(["a", "b"]);
  });

  it("marks only pasted rows", () => {
    expect(isPastedRow("pasted:call:a.b.v1")).toBe(true);
    expect(isPastedRow("action:a.b.v1")).toBe(false);
    expect(isPastedRow(undefined)).toBe(false);
  });
});

describe("parseCallLine: options the CLI reads anywhere", () => {
  it("takes --profile's value as the option's, not as the input, and lists it as not used", () => {
    expect(parseCallLine(`mini call notes.create.v2 '{"title":"a"}' --profile work`)).toEqual({ actionId: "notes.create.v2", input: { title: "a" }, ignored: ["--profile work"] });
    expect(parseCallLine("mini call notes.list.v1 --profile=work --no-wait")).toEqual({ actionId: "notes.list.v1", input: {}, ignored: ["--profile work", "--no-wait"] });
  });

  it("reads options written before the action", () => {
    expect(parseCallLine(`mini call --as-agent Scout --profile work notes.create.v2 '{"title":"a"}'`)).toEqual({ actionId: "notes.create.v2", input: { title: "a" }, asAgent: "Scout", ignored: ["--profile work"] });
    expect(parseCallLine("mini call --no-wait")?.error).toBe("This line does not name an action.");
    expect(parseCallLine("mini call --as-agent")?.error).toBe("This line does not name an action.");
  });

  it("says a line that reads its input from the terminal cannot be performed here", () => {
    expect(parseCallLine("mini call notes.create.v2 - < note.json")?.error).toContain("Mini performs only a single mini call line");
    expect(parseCallLine("mini call notes.create.v2 -")?.error).toBe("This line reads its input from the terminal, which Mini cannot see. Put the JSON in the line instead.");
  });
});

describe("pastedValues", () => {
  it("fills the form from the line, by type, and lists keys the action does not take", () => {
    const { values, unfilled, left } = pastedValues(fields, { title: "Plan", size: 4, pinned: true, tone: "cool", extra: 1 });
    expect(values).toMatchObject({ title: "Plan", size: "4", pinned: true, tone: "cool" });
    expect(unfilled).toEqual([]);
    expect(left).toEqual(["extra"]);
  });

  it("does not take a choice the action does not offer", () => {
    const { values, unfilled } = pastedValues(fields, { title: "x", size: 1, tone: "loud" });
    expect(values.tone).toBe("");
    expect(unfilled).toEqual(["tone"]);
  });
});

describe("secrets never go into a copied line", () => {
  it("knows secret field names by their words", () => {
    for (const k of ["password", "apiKey", "api_key", "authToken", "cardNumber", "cvc", "pin", "otp", "clientSecret"]) expect(isSecretKey(k), k).toBe(true);
    for (const k of ["pinned", "title", "keyboard", "cardinality"]) expect(isSecretKey(k), k).toBe(false);
  });

  it("knows secrets by their shape", () => {
    expect(looksSecret("4242 4242 4242 4242")).toBe(true);
    expect(looksSecret("4242424242424241")).toBe(false); // fails Luhn: an id, not a card
    expect(looksSecret("eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc")).toBe(true);
    expect(looksSecret("ghp_abcdefghijklmnopqrstuvwxyz0123")).toBe(true);
    expect(looksSecret("sk-live-abcdefghijklmnopqrstu")).toBe(true);
    expect(looksSecret("aZ3kP9qL2mX7vB1nC8dF4gH6jK0sT5wY")).toBe(true);
    for (const s of [`gl${"pat-"}a1B2c3D4e5F6g7H8i9J0`, "Bearer a1b2.c3d4.e5f6", "postgres://app:sunshine@db.example/main", `-----BEGIN PRIVATE ${"KEY"}-----\nMIIE`]) expect(looksSecret(s), s).toBe(true);
    for (const s of ["Basic understanding", "https://a.example:8443/@ada", "mailto:ada@example.com"]) expect(looksSecret(s), s).toBe(false);
    expect(looksSecret("Quarterly plan for the team")).toBe(false);
    expect(looksSecret(42)).toBe(false);
  });

  it("controlCallLine writes a placeholder where a control's fixed value is a secret", () => {
    const fs = schemaToFields({ type: "object", properties: { token: { type: "string" }, tag: { type: "string" } }, required: ["tag"] });
    expect(controlCallLine("app.sync.v1", fs, { token: "abc", tag: "red" })).toBe(`mini call app.sync.v1 '{"token":"<token>","tag":"red"}'`);
    expect(controlCallLine("app.pay.v1", [], { note: "4242 4242 4242 4242" })).toBe(`mini call app.pay.v1 '{"note":"<note>"}'`);
    expect(controlCallLine("app.x.v1", [], { opts: { password: "hunter2", depth: 2 } })).toBe(`mini call app.x.v1 '{"opts":{"password":"<password>","depth":2}}'`);
  });

  it("scrubSecrets reaches into arrays and objects", () => {
    expect(scrubSecrets({ list: [{ apiKey: "k" }, "fine"] })).toEqual({ list: [{ apiKey: "<apiKey>" }, "fine"] });
  });
});
