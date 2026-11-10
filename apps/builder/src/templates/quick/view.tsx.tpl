import "@mini/kit"; // design tokens and base styles; light and dark follow the shell
import { h, render } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import "./styles.css";

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* the sandbox may refuse: try the old way */ }
  try {
    const ta = document.createElement("textarea");
    ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.append(ta); ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch { return false; }
}

function App() {
  const [snippets, setSnippets] = useState([]);
  const [q, setQ] = useState("");
  const [copied, setCopied] = useState("");
  const input = useRef(null);

  const load = () => mini.call("quick.list.v1", {}).then((r) => setSnippets(r.snippets));
  useEffect(() => { load(); input.current && input.current.focus(); }, []);

  const copy = async (s) => {
    if (await copyText(s.text)) { setCopied(s.id); setTimeout(() => setCopied(""), 1200); }
  };
  // The command-palette action: "Copy snippet" runs here, in the open view, where the clipboard is.
  useEffect(() => {
    mini.handle("quick.copy.v1", async (args) => {
      const s = snippets.find((x) => x.id === args.id || x.title === args.title);
      if (!s) throw new Error("No snippet with that name.");
      await copyText(s.text);
      return { copied: true, title: s.title };
    });
  }, [snippets]);

  const shown = snippets.filter((s) => (s.title + " " + s.text).toLowerCase().includes(q.toLowerCase()));
  const onKey = (e) => { if (e.key === "Enter" && shown[0]) copy(shown[0]); };

  return h("main", { class: "quick" },
    h("label", { class: "lbl", for: "q" }, "Find a snippet"),
    h("input", { id: "q", ref: input, class: "inp", value: q, placeholder: "Type, then press Enter to copy", onInput: (e) => setQ(e.target.value), onKeyDown: onKey }),
    h("ul", { class: "snips", "aria-label": "Snippets" },
      shown.map((s) => h("li", { key: s.id, class: "snip" },
        h("div", { class: "txt" }, h("b", { class: "ell" }, s.title), h("span", { class: "muted ell mono" }, s.text)),
        h("button", { class: "btn sm", "aria-label": "Copy " + s.title, onClick: () => copy(s) }, copied === s.id ? "Copied" : "Copy")))),
    shown.length ? null : h("p", { class: "muted" }, "Nothing matches. Clear the search to see all snippets."));
}

const root = document.getElementById("app");
mini.ready().then(
  () => { render(h(App), root); mini.ui.setTitle("Quick commands"); },
  (e) => { root.textContent = e.message; },
);
