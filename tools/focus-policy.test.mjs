import { strict as assert } from "node:assert";
import { test } from "node:test";
import { POLICY_TEXT, classifyFocusPolicy, correlateFocusPolicy, parseFocusDiagnostic } from "./focus-policy.mjs";

// Synthetic protocol data, independent of installed packages, minified bundles, and scratch captures.
function evidence() {
  const script = "http://127.0.0.1:4321/apps/dev.mini.terminal/1.0.0/ui/assets/terminal.js";
  const callFrames = [{ functionName: "owner.<computed>", url: "", lineNumber: 12, columnNumber: 8 },
    ...["focus", "focus", "focus", ""].map((functionName, i) => ({ functionName, url: script, lineNumber: 20 + i, columnNumber: 40 + i }))];
  return {
    entry: { source: "violation", level: "error", text: POLICY_TEXT, timestamp: 10000.5, lineNumber: 12, stackTrace: { callFrames } },
    trace: { at: 10000, url: script.replace("assets/terminal.js", "index.html?view=main&instance=test"),
      active: false, hasFocus: false, focused: false, targetVisible: true, visibility: "visible",
      element: '<textarea class="xterm-helper-textarea" aria-label="Terminal input"></textarea>',
      stack: callFrames.slice(1).map((f) => `at ${f.functionName} (${f.url}:${f.lineNumber + 1}:${f.columnNumber + 1})`).join("\n") },
    click: { at: 9980, trusted: true, active: true, label: "Terminal" },
    consoleEntry: { at: 10002, text: POLICY_TEXT, type: "error", location: { url: "", lineNumber: 12, columnNumber: 0 } },
  };
}

test("parses only prefixed object diagnostics with finite timestamps", () => {
  const { trace, click } = evidence();
  assert.deepEqual(parseFocusDiagnostic("FOCUS_TRACE " + JSON.stringify(trace)), { kind: "FOCUS_TRACE", value: trace });
  assert.deepEqual(parseFocusDiagnostic("SHELL_CLICK " + JSON.stringify(click)), { kind: "SHELL_CLICK", value: click });
  for (const text of ["ordinary console output", " FOCUS_TRACE {}", "FOCUS_TRACE {", "FOCUS_TRACE null",
    "FOCUS_TRACE []", "FOCUS_TRACE 42", "FOCUS_TRACE {}", 'FOCUS_TRACE {"at":"10000"}',
    'FOCUS_TRACE {"at":1e999}', "SHELL_CLICK undefined"]) assert.equal(parseFocusDiagnostic(text), null, text);
});

test("classifies only the corroborated browser refusal and retains original evidence", () => {
  const { entry, trace, click } = evidence();
  assert.deepEqual(classifyFocusPolicy(entry, [trace], [click]),
    { classification: "expected-browser-policy-refusal", entry, trace, click });
  assert.equal(classifyFocusPolicy(entry, [], [click]), null);
  assert.equal(classifyFocusPolicy(entry, [trace], []), null);
});

test("rejects changed policy metadata, missing Terminal stacks and wrong native locations", () => {
  const { entry, trace, click } = evidence();
  for (const patch of [{ source: "javascript" }, { level: "warning" }, { text: POLICY_TEXT + " extra" },
    { text: "Permissions policy violation: camera is not allowed." }, { timestamp: undefined },
    { stackTrace: undefined }, { stackTrace: {} },
    { stackTrace: { callFrames: entry.stackTrace.callFrames.map((f) => ({ ...f, functionName: "other" })) } },
    { stackTrace: { callFrames: entry.stackTrace.callFrames.map((f) => ({ ...f, url: f.url.replace("dev.mini.terminal", "dev.mini.notes") })) } }]) {
    assert.equal(classifyFocusPolicy({ ...entry, ...patch }, [trace], [click]), null, JSON.stringify(patch));
  }
  assert.equal(classifyFocusPolicy(entry, [{ ...trace, stack: trace.stack.replace(":21:41", ":22:41") }], [click]), null);
});

test("requires a visible Terminal textarea, expired activation and refused native focus", () => {
  const { entry, trace, click } = evidence();
  for (const patch of [{ active: true }, { active: undefined }, { hasFocus: true }, { focused: true },
    { targetVisible: false }, { visibility: "hidden" }, { element: "window" }, { element: undefined },
    { element: '<div class="xterm-helper-textarea"></div>' }, { stack: undefined },
    { url: "invalid" }, { url: trace.url.replace("dev.mini.terminal/", "dev.mini.terminal-impostor/") },
    { at: entry.timestamp - 100 }, { at: entry.timestamp + 100 }]) {
    assert.equal(classifyFocusPolicy(entry, [{ ...trace, ...patch }], [click]), null, JSON.stringify(patch));
  }
});

test("requires a trusted, recently activated Terminal shell click before the native call", () => {
  const { entry, trace, click } = evidence();
  for (const patch of [{ trusted: false }, { trusted: undefined }, { active: false }, { label: "Notes" },
    { at: trace.at + 1 }, { at: trace.at - 1000 }]) {
    assert.equal(classifyFocusPolicy(entry, [trace], [{ ...click, ...patch }]), null, JSON.stringify(patch));
  }
});

test("chooses the closest valid native call without mutating the traces", () => {
  const { entry, trace, click } = evidence();
  const traces = [{ ...trace, at: trace.at - 50 }, trace];
  assert.equal(classifyFocusPolicy(entry, traces, [click]).trace, trace);
  assert.equal(traces[0].at, trace.at - 50);
});

test("zero warnings succeeds and uncorrelated entries or console messages fail", () => {
  const { entry, trace, click, consoleEntry } = evidence();
  assert.deepEqual(correlateFocusPolicy([], [], [], []), { diagnostics: [], unclassified: [], unmatchedConsole: [], ok: true });
  assert.equal(correlateFocusPolicy([entry], [trace], [click], [consoleEntry]).ok, true);
  assert.equal(correlateFocusPolicy([entry], [], [click], [consoleEntry]).ok, false);
  assert.equal(correlateFocusPolicy([entry], [trace], [click], []).ok, false);
  assert.equal(correlateFocusPolicy([], [trace], [click], [consoleEntry]).ok, false);
});

test("requires console time, severity, exact text and exact source location", () => {
  const { entry, trace, click, consoleEntry } = evidence();
  for (const patch of [{ at: entry.timestamp + 100 }, { type: "warning" }, { text: POLICY_TEXT + " extra" },
    { location: { ...consoleEntry.location, lineNumber: 13 } },
    { location: { ...consoleEntry.location, columnNumber: 9 } },
    { location: { ...consoleEntry.location, url: trace.url } }]) {
    assert.equal(correlateFocusPolicy([entry], [trace], [click], [{ ...consoleEntry, ...patch }]).ok, false);
  }
});

test("consumes each trace and console message once, retaining unmatched evidence", () => {
  const { entry, trace, click, consoleEntry } = evidence();
  const secondEntry = structuredClone(entry), secondTrace = structuredClone(trace), secondConsole = structuredClone(consoleEntry);
  const duplicate = correlateFocusPolicy([entry, secondEntry], [trace], [click], [consoleEntry, secondConsole]);
  assert.equal(duplicate.ok, false);
  assert.equal(duplicate.diagnostics.length, 1);
  assert.deepEqual(duplicate.unclassified, [secondEntry]);
  assert.deepEqual(duplicate.unmatchedConsole, [secondConsole]);
  assert.equal(correlateFocusPolicy([entry, secondEntry], [trace, secondTrace], [click], [consoleEntry]).ok, false);
  // A single trusted click may cause two native calls, each needing its own trace and console entry.
  assert.equal(correlateFocusPolicy([entry, secondEntry], [trace, secondTrace], [click], [consoleEntry, secondConsole]).ok, true);
});
