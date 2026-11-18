export const POLICY_TEXT = "Permissions policy violation: focus-without-user-activation is not allowed in this document.";

const terminalScript = (url) => {
  try { return new URL(url).pathname.startsWith("/apps/dev.mini.terminal/"); }
  catch { return false; }
};

export function parseFocusDiagnostic(text) {
  const prefix = ["FOCUS_TRACE ", "SHELL_CLICK "].find((p) => text.startsWith(p));
  if (!prefix) return null;
  try {
    const value = JSON.parse(text.slice(prefix.length));
    return value && typeof value === "object" && !Array.isArray(value) && Number.isFinite(value.at)
      ? { kind: prefix.trim(), value } : null;
  } catch { return null; }
}

export function classifyFocusPolicy(entry, traces, clicks) {
  const frames = entry.stackTrace?.callFrames?.filter((f) => terminalScript(f.url)) ?? [];
  if (entry.source !== "violation" || entry.level !== "error" || entry.text !== POLICY_TEXT ||
      !Number.isFinite(entry.timestamp) || !frames.some((f) => f.functionName === "focus")) return null;
  const candidates = traces.filter((t) => terminalScript(t.url) && Math.abs(t.at - entry.timestamp) < 100 &&
    t.active === false && t.hasFocus === false && t.focused === false && t.targetVisible === true &&
    t.visibility === "visible" && typeof t.element === "string" && t.element.startsWith("<textarea ") &&
    t.element.includes('class="xterm-helper-textarea"') && typeof t.stack === "string" &&
    frames.slice(0, 4).every((f) => t.stack.includes(`${f.url}:${f.lineNumber + 1}:${f.columnNumber + 1}`)));
  candidates.sort((a, b) => Math.abs(a.at - entry.timestamp) - Math.abs(b.at - entry.timestamp));
  for (const trace of candidates) {
    const click = clicks.find((c) => c.trusted === true && c.active === true && c.label === "Terminal" &&
      c.at <= trace.at && trace.at - c.at < 1000);
    if (click) return { classification: "expected-browser-policy-refusal", entry, trace, click };
  }
  return null;
}

export function correlateFocusPolicy(entries, traces, clicks, consoleEntries) {
  const remainingTraces = new Set(traces), remainingConsole = new Set(consoleEntries);
  const diagnostics = [], unclassified = [];
  for (const entry of entries) {
    const diagnostic = classifyFocusPolicy(entry, [...remainingTraces], clicks);
    const frame = entry.stackTrace?.callFrames?.[0];
    // Log entries expose a source line but no column; Playwright reports their console column as zero.
    const consoleEntry = frame && [...remainingConsole].find((c) => c.text === POLICY_TEXT && c.type === "error" &&
      Math.abs(c.at - entry.timestamp) < 100 && c.location.url === frame.url &&
      c.location.lineNumber === entry.lineNumber && c.location.columnNumber === 0);
    if (!diagnostic || !consoleEntry) { unclassified.push(entry); continue; }
    remainingTraces.delete(diagnostic.trace);
    remainingConsole.delete(consoleEntry);
    diagnostics.push({ ...diagnostic, consoleEntry });
  }
  return { diagnostics, unclassified, unmatchedConsole: [...remainingConsole],
    ok: unclassified.length === 0 && remainingConsole.size === 0 };
}

// Only injected by the checker. Observe native calls without changing their arguments or return value.
export function instrumentFocusForTest() {
  if (window === window.top) {
    document.addEventListener("click", (e) => {
      const button = e.target instanceof Element ? e.target.closest("button.app-btn") : null;
      if (e.isTrusted && button) console.debug("SHELL_CLICK " + JSON.stringify({ at: Date.now(), trusted: e.isTrusted,
        label: button.getAttribute("aria-label"), active: navigator.userActivation.isActive }));
    }, true);
    return;
  }
  if (!location.pathname.startsWith("/apps/dev.mini.terminal/")) return;
  for (const [owner, key] of [[HTMLElement.prototype, "focus"], [window, "focus"]]) {
    const original = owner[key];
    owner[key] = function (...args) {
      const before = { at: Date.now(), url: location.href,
        targetVisible: this instanceof Element ? this.checkVisibility({ visibilityProperty: true }) : false,
        element: this instanceof Element ? this.outerHTML.slice(0, 240) : "window",
        active: navigator.userActivation.isActive, activated: navigator.userActivation.hasBeenActive,
        hasFocus: document.hasFocus(), visibility: document.visibilityState, stack: new Error().stack };
      const result = Reflect.apply(original, this, args);
      console.debug("FOCUS_TRACE " + JSON.stringify({ ...before, focused: document.activeElement === this }));
      return result;
    };
  }
}
