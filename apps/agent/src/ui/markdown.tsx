// Small, safe Markdown subset for model text: paragraphs, headings, lists, code blocks, inline code, bold, italics, links.
// Builds vnodes directly (never innerHTML), so model output cannot inject markup.
import { IconSwapButton } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { copyText } from "./copy";

const SAFE_URL = /^(https?:|mailto:)/i;

function inline(text: string, key = 0): ComponentChildren[] {
  const out: ComponentChildren[] = [];
  const re = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\[[^\]\n]+\]\([^)\s]+\))|(https?:\/\/[^\s)<>"']+[^\s)<>"'.,;:!?])|(\*[^*\n]+\*|_[^_\n]+_)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let k = key;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const t = m[0];
    if (m[1]) out.push(<code key={k++} class="md-code">{t.slice(1, -1)}</code>);
    else if (m[2]) out.push(<strong key={k++}>{t.slice(2, -2)}</strong>);
    else if (m[3]) {
      const i = t.indexOf("](");
      const label = t.slice(1, i);
      const href = t.slice(i + 2, -1);
      out.push(SAFE_URL.test(href) ? <a key={k++} href={href} target="_blank" rel="noopener noreferrer">{label}</a> : label);
    } else if (m[4]) out.push(<a key={k++} href={t} target="_blank" rel="noopener noreferrer">{t}</a>);
    else if (m[5]) out.push(<em key={k++}>{t.slice(1, -1)}</em>);
    last = m.index + t.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function Markdown({ text, caret }: { text: string; caret?: boolean }) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const blocks: ComponentChildren[] = [];
  let i = 0;
  let k = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (/^```/.test(line)) {
      const lang = line.slice(3).trim();
      const body: string[] = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i])) body.push(lines[i++]);
      i++;
      const code = body.join("\n");
      blocks.push(
        <div key={k++} class="md-pre-wrap">
          <pre class="md-pre" data-lang={lang || undefined}><code>{code}</code></pre>
          <IconSwapButton class="md-copy" icon="copy" activeIcon="check" label={lang ? `Copy ${lang} code` : "Copy code"} activeLabel="Copied" size={13} onClick={() => copyText(code)} />
        </div>,
      );
      continue;
    }
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    if (h) {
      blocks.push(<div key={k++} class={`md-h md-h${h[1].length}`}>{inline(h[2])}</div>);
      i++;
      continue;
    }
    if (/^\s*([-*•]|\d+[.)])\s+/.test(line)) {
      const ordered = /^\s*\d+[.)]/.test(line);
      const items: string[] = [];
      while (i < lines.length && /^\s*([-*•]|\d+[.)])\s+/.test(lines[i])) {
        let item = lines[i].replace(/^\s*([-*•]|\d+[.)])\s+/, "");
        i++;
        while (i < lines.length && /^\s{2,}\S/.test(lines[i]) && !/^\s*([-*•]|\d+[.)])\s+/.test(lines[i])) item += " " + lines[i++].trim();
        items.push(item);
      }
      const L = ordered ? "ol" : "ul";
      blocks.push(<L key={k++} class="md-list">{items.map((it, j) => <li key={j}>{inline(it)}</li>)}</L>);
      continue;
    }
    if (!line.trim()) {
      i++;
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^```/.test(lines[i]) && !/^#{1,4}\s/.test(lines[i]) && !/^\s*([-*•]|\d+[.)])\s+/.test(lines[i])) para.push(lines[i++]);
    blocks.push(<p key={k++} class="md-p">{inline(para.join("\n"))}</p>);
  }
  if (caret) {
    const lastB = blocks.length ? blocks.length - 1 : -1;
    const caretEl = <span class="caret" aria-hidden="true" />;
    if (lastB < 0) blocks.push(<p key="c" class="md-p">{caretEl}</p>);
    else blocks.push(<span key="c" class="caret-wrap">{caretEl}</span>);
  }
  return <div class="md">{blocks}</div>;
}
