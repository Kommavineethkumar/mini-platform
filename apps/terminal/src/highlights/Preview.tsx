// A few lines of a terminal as the highlights colour them, in the colours the terminal has.
import { useMemo } from "preact/hooks";
import type { ITheme } from "@xterm/xterm";
import { compile, hits, spansOf, type Rule, type Span } from "./model";
import { Painter } from "./paint";

/** What each line shows, and how many have something in them. */
export function look(rules: readonly Rule[], lines: readonly string[]): { spans: Span[][]; matched: number } {
  const list = rules.flatMap((r) => { const c = compile(r); return c.ok ? [c.matcher] : []; });
  const spans = lines.map((l) => spansOf(list.map((m) => ({ rule: m.rule, ranges: hits(m, l) })), l.length));
  return { spans, matched: spans.filter((s) => s.length).length };
}
export const matchedWords = (n: number, of: number): string => (n === 0 ? "No line here matches" : `${n} of ${of} lines ${n === 1 ? "matches" : "match"}`);

const styleOf = (painter: Painter, s: Span) => { const p = painter.of(s); return { ...(p.fg ? { color: p.fg } : {}), ...(p.bg ? { background: p.bg } : {}), ...(p.under ? { "--hl": p.under } : {}) }; };

export function Preview({ rules, lines, theme, label }: { rules: readonly Rule[]; lines: readonly string[]; theme: ITheme; label: string }) {
  const painter = useMemo(() => new Painter(theme), [theme]);
  const { spans } = useMemo(() => look(rules, lines), [rules, lines]);
  return (
    // biome-ignore lint/a11y/useSemanticElements: lines of text with a name, not a set of fields
    // biome-ignore lint/a11y/noNoninteractiveTabindex: long lines scroll sideways, which the keyboard must reach too
    <pre class="hl-see" role="group" tabIndex={0} aria-label={label} style={{ background: theme.background, color: theme.foreground }}>
      {lines.map((text, i) => {
        const out = [];
        let at = 0;
        for (const s of spans[i]!) {
          if (s.from > at) out.push(text.slice(at, s.from));
          out.push(<span key={s.from} data-under={s.rule.look === "underline" ? "" : undefined} style={styleOf(painter, s)}>{text.slice(s.from, s.to)}</span>);
          at = s.to;
        }
        // biome-ignore lint/suspicious/noArrayIndexKey: a line is its place
        return <div key={i}>{out}{text.slice(at) || (out.length ? "" : "\u200b")}</div>;
      })}
    </pre>
  );
}

/** One rule's look on two letters, for its row in a list. */
export function Swatch({ rule, theme, text = "Abc" }: { rule: Pick<Rule, "color" | "look">; theme: ITheme; text?: string }) {
  const painter = useMemo(() => new Painter(theme), [theme]);
  return <span class="hl-swatch" aria-hidden="true" style={{ background: theme.background, color: theme.foreground }}><span data-under={rule.look === "underline" ? "" : undefined} style={styleOf(painter, { rule: rule as Rule, from: 0, to: 1 })}>{text}</span></span>;
}
