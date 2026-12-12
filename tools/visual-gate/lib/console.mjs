// Check 11: console errors, page errors, failed requests and HTTP errors per state, minus the declared baseline.
export function consoleSink(page) {
  const buf = [];
  page.on("console", (m) => { if (m.type() === "error" || (m.type() === "warning" && /error|fail/i.test(m.text()))) buf.push({ type: m.type(), text: m.text().slice(0, 300) }); });
  page.on("pageerror", (e) => buf.push({ type: "pageerror", text: String(e).slice(0, 300) }));
  page.on("requestfailed", (r) => buf.push({ type: "requestfailed", text: `${r.method()} ${r.url().slice(0, 160)} ${r.failure()?.errorText || ""}` }));
  page.on("response", (r) => { if (r.status() >= 400) buf.push({ type: "http", text: `${r.status()} ${r.request().method()} ${r.url().slice(0, 160)}` }); });
  return { take() { return buf.splice(0); } };
}
export function consoleViolations(entries, baseline) {
  const res = baseline.map((b) => (b instanceof RegExp ? b : new RegExp(b.re, "i")));
  const out = [];
  for (const e of entries) {
    if (res.some((re) => re.test(e.text))) continue;
    out.push({ check: 11, rule: `console-${e.type}`, sev: e.type === "pageerror" ? "S2" : "S3", sig: e.text.replace(/\/\/(127\.0\.0\.1|localhost):\d+/g, "//host").replace(/\d+/g, "#").slice(0, 160), sel: "", rect: null, msg: e.text });
  }
  return out;
}
