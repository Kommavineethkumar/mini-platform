import "@mini/kit"; // design tokens and base styles; light and dark follow the shell
import { h, render } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import "./styles.css";

const SAMPLE = "Fix login redirect | 5 | 2\nDark mode for settings | 2 | 3\nUpgrade build tooling | 3 | 5\nTypo on pricing page | 1 | 1";

const parse = (text) => text.split("\n").map((l) => l.split("|").map((p) => p.trim())).filter((p) => p[0])
  .map(([title, impact, effort]) => ({ title, impact: Number(impact) || 1, effort: Number(effort) || 1 }));
const toMarkdown = (rows) => "# Sprint triage\n\n" + rows.map((r, i) => (i + 1) + ". " + r.title + " (impact " + r.impact + ", effort " + r.effort + ")").join("\n") + "\n";

function App() {
  const [text, setText] = useState(SAMPLE);
  const [ranked, setRanked] = useState([]);
  const [status, setStatus] = useState("");
  const [copied, setCopied] = useState(false);
  const items = useMemo(() => parse(text), [text]);

  useEffect(() => { mini.call("triage.score.v1", { items }).then((r) => setRanked(r.ranked)); }, [text]);

  const save = async () => {
    try { const r = await mini.call("triage.save.v1", { items: ranked }); setStatus("Saved to " + r.path); }
    catch (e) { setStatus(e.message); }
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(toMarkdown(ranked)); setCopied(true); setTimeout(() => setCopied(false), 1200); } catch { setStatus("The clipboard is not available here."); }
  };

  return h("main", { class: "triage" },
    h("label", { class: "lbl", for: "items" }, "Tickets: title | impact 1-5 | effort 1-5"),
    h("textarea", { id: "items", class: "inp mono", rows: 6, value: text, onInput: (e) => setText(e.target.value) }),
    h("ol", { class: "rank", "aria-label": "Ranked tickets" },
      ranked.map((r) => h("li", { key: r.title, class: "rk" },
        h("b", { class: "ell" }, r.title),
        h("span", { class: "muted num" }, "score " + r.score)))),
    h("div", { class: "row" },
      h("button", { class: "btn primary", onClick: save, disabled: !ranked.length }, "Save to workspace"),
      h("button", { class: "btn", onClick: copy, disabled: !ranked.length }, copied ? "Copied" : "Copy as Markdown"),
      h("span", { class: "muted", "aria-live": "polite" }, status)));
}

const root = document.getElementById("app");
mini.ready().then(
  () => { render(h(App), root); mini.ui.setTitle("Sprint triage"); },
  (e) => { root.textContent = e.message; },
);
