import { useLayoutEffect, useRef, useState } from "preact/hooks";
import type { ExtensionContribution } from "@mini/types";
import type { Block } from "../core/reader";
import { mini } from "../mini";
import { copyText } from "../clipboard";
import { selectionParts } from "./Highlights";
import "./readerActions.css";

const POINT = "browser.reader.actions";
const MAX_SELECTION = 8192;

type Response = { pending: true } | { text: string } | { error: string };

/** Check only the selection endpoints while the person is dragging. Read the text only on a command. */
function selectedArticle(panel: HTMLElement): HTMLElement | null {
  const article = panel.parentElement?.querySelector<HTMLElement>(".reader");
  const selection = panel.ownerDocument.getSelection();
  if (!article || !selection || selection.rangeCount !== 1 || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  for (const edge of [range.startContainer, range.endContainer]) {
    const el = edge.nodeType === 3 ? edge.parentElement : edge as Element;
    if (!article.contains(el?.closest?.("[data-b]") ?? null)) return null;
  }
  return article;
}

/** The plain and typeset readers use the same article blocks. Never include margin notes, the URL or the page title. */
export function ReaderActions({ blocks }: { blocks: readonly Block[] }) {
  const panel = useRef<HTMLElement>(null);
  const generation = useRef(0);
  const [actions, setActions] = useState<ExtensionContribution[]>([]);
  const [offered, setOffered] = useState(false);
  const [response, setResponse] = useState<Response | null>(null);
  const [copyStatus, setCopyStatus] = useState("");
  const close = () => {
    ++generation.current;
    setOffered(false);
    setResponse(null);
    setCopyStatus("");
  };

  useLayoutEffect(() => {
    if (!mini.isReady || !mini.extensions?.watch) return;
    let active = true;
    const stop = mini.extensions.watch(POINT, (items) => {
      if (!active) return;
      close();
      setActions(items.filter(item => item.slot === "context-menu" && item.calls.includes("call")));
    });
    return () => { active = false; ++generation.current; stop(); };
  }, []);

  useLayoutEffect(() => {
    const el = panel.current;
    if (!el || actions.length === 0) return;
    const doc = el.ownerDocument;
    const selection = (event?: Event) => {
      // A textarea also fires a bubbling selectionchange when its result is populated.
      if (event && (event.target !== doc || el.contains(doc.activeElement))) return;
      close();
      setOffered(!!selectedArticle(el));
    };
    const dismiss = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    const outside = (e: Event) => { if (!el.contains(e.target as Node)) close(); };
    doc.addEventListener("selectionchange", selection);
    doc.addEventListener("keydown", dismiss);
    doc.addEventListener("pointerdown", outside);
    selection();
    return () => {
      ++generation.current;
      doc.removeEventListener("selectionchange", selection);
      doc.removeEventListener("keydown", dismiss);
      doc.removeEventListener("pointerdown", outside);
    };
  }, [actions, blocks]);

  const run = async (action: ExtensionContribution) => {
    const root = panel.current && selectedArticle(panel.current);
    const parts = root && selectionParts(root);
    if (!parts) { close(); return; }
    const text = parts.map(p => blocks[p.block]?.text.slice(p.start, p.end)).join("\n\n");
    if (!text.trim() || text.length > MAX_SELECTION) {
      setResponse({ error: "Select a passage of up to 8,192 characters." });
      return;
    }
    const mine = ++generation.current;
    setResponse({ pending: true });
    try {
      const result = await mini.extensions.call<{ text: string }>(POINT, action.id, "call", { text });
      if (mine !== generation.current) return;
      if (typeof result?.text !== "string" || !result.text || result.text.length > 24578) {
        setResponse({ error: "This add-on returned no usable text." });
      } else setResponse({ text: result.text });
    } catch {
      if (mine === generation.current) setResponse({ error: "The add-on could not finish. Select the passage to try again." });
    }
  };

  const copy = async (text: string) => {
    const mine = generation.current;
    const ok = await copyText(text);
    if (mine === generation.current) setCopyStatus(ok ? "Copied" : "Select the result and copy it using your keyboard.");
  };

  return (
    <section ref={panel} class="reader-actions" aria-label="Reader add-ons" hidden={!offered || !actions.length}>
      {offered && actions.length > 0 && <>
        {!response && actions.map(a => <div class="reader-command" key={a.id}>
          <span>Send selection to {a.pluginId}</span>
          <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => void run(a)}>{a.title}</button>
        </div>)}
        {response && "pending" in response && <span role="status">Waiting for add-on…</span>}
        {response && "error" in response && <span role="alert">{response.error}</span>}
        {response && "text" in response && <>
          <textarea aria-label="Add-on result" readOnly rows={4} value={response.text} />
          <span role="status">{copyStatus}</span>
          <button type="button" onClick={() => void copy(response.text)}>Copy</button>
        </>}
        <button type="button" onClick={close}>Close</button>
      </>}
    </section>
  );
}
