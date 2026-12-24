/** biome-ignore-all lint/a11y/useFocusableInteractive: the combobox pattern with aria-activedescendant: the field keeps the focus, the rows never take it */
/** biome-ignore-all lint/a11y/useKeyWithClickEvents: every key is handled on the field that has the focus */
// Every language the Editor has colours for, to pick another one for this file: type a few letters, Enter takes the row.
import { useEffect, useId, useMemo, useRef, useState } from "preact/hooks";
import { Button, Icon, Popover } from "@mini/kit/src/components";
import { fuzzy } from "../fuzzy";
import { LANG_LABEL, type Lang, langNamed } from "../paths";
import { type Ending, isMixed } from "../show/endings";
import "./langs.css";

/** What there is to say of the file's lines, and to put right. `ends` is null and `cut` false for most files: then nothing shows. */
export interface FileLines { ends: string | null; ending: Ending | undefined; cut(): boolean; onEnding(eol: "\n" | "\r\n"): void; onEnd(): void }
interface Row { lang: Lang; label: string; sub?: string }

export function LangMenu({ x, y, lang, own, lines, onPick, onClose }: { x: number; y: number; lang: Lang; own: Lang; lines: FileLines; onPick: (lang: Lang) => void; onClose: () => void }) {
  const [q, setQ] = useState("");
  const id = useId(), list = useRef<HTMLDivElement>(null), composing = useRef(false);
  const all = useMemo((): Row[] => {
    const rows: Row[] = Object.entries(LANG_LABEL).map(([l, label]) => ({ lang: l as Lang, label })).sort((a, b) => a.label.localeCompare(b.label, "en", { sensitivity: "base" }));
    rows.unshift({ lang: null, label: "Plain text" });
    // What the file itself says comes first while something else is chosen, so there is a way back.
    const back = lang !== own ? rows.findIndex((r) => r.lang === own) : -1;
    return back < 0 ? rows : [{ ...(rows[back] as Row), sub: "from the file" }, ...rows.filter((_, i) => i !== back)];
  }, [lang, own]);
  const rows = useMemo(() => {
    const s = q.trim();
    if (!s) return all;
    // "py", "golang" and "c++" are found as people say them.
    const named = langNamed(s), hit = (r: Row) => (named && r.lang === named ? 1e6 : fuzzy(s, r.label)?.score ?? Number.NEGATIVE_INFINITY);
    return all.map((r) => ({ r, n: hit(r) })).filter((x) => x.n > Number.NEGATIVE_INFINITY).sort((a, b) => b.n - a.n).map((x) => x.r);
  }, [q, all]);
  const [i, setI] = useState(() => (all[0]?.sub ? 0 : Math.max(0, all.findIndex((r) => r.lang === lang))));
  const at = Math.min(i, rows.length - 1), row = rows[at];
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" }); }, [at, rows]);
  const [cut] = useState(lines.cut), { ends, ending } = lines, mixed = !!ending && isMixed(ending);
  const then = (fn: () => void) => () => { onClose(); fn(); };
  const pick = (r: Row | undefined) => { if (r) { onPick(r.lang); onClose(); } };
  const key = (e: KeyboardEvent) => {
    if (composing.current || e.isComposing) return;
    const go = { ArrowDown: at + 1, ArrowUp: at - 1, PageDown: at + 8, PageUp: at - 8 }[e.key];
    if (go !== undefined) { e.preventDefault(); setI(Math.max(0, Math.min(rows.length - 1, go))); }
    else if (e.key === "Enter") { e.preventDefault(); pick(row); }
  };
  return (
    <Popover x={x} y={y - 6} up width={232} role="dialog" modal label="Colours for this file" onClose={onClose}>
      <div class="lang-pick">
        <input role="combobox" aria-expanded="true" aria-controls={id} aria-activedescendant={row ? `${id}-${at}` : undefined} aria-label="Find a language" placeholder="Find a language" value={q} spellcheck={false}
          onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }} onInput={(e) => { setQ(e.currentTarget.value); setI(0); }} onKeyDown={key} />
        <div ref={list} class="lang-list" id={id} role="listbox" aria-label="Languages">
          {rows.map((r, n) => (
            <div key={r.lang ?? "plain"} id={`${id}-${n}`} class="lang-row" role="option" aria-selected={n === at} onMouseMove={() => { if (n !== at) setI(n); }} onClick={() => pick(r)}>
              <span class="n">{r.label}</span>{r.sub && <span class="s">{r.sub}</span>}{r.lang === lang && <><Icon name="check" size={13} /><span class="sr-only">, in use</span></>}
            </div>
          ))}
          {!rows.length && <p class="lang-none" role="status">No language matches.</p>}
        </div>
        {(ends || cut) && <div class="lang-file">
          {ends && <><p>{ends}. Save the file with</p>
            <span>{(mixed || !ending?.lf) && <Button size="sm" label="Save with Unix (LF) line endings" onClick={then(() => lines.onEnding("\n"))}>Unix (LF)</Button>}
              {(mixed || !ending?.crlf) && <Button size="sm" label="Save with Windows (CRLF) line endings" onClick={then(() => lines.onEnding("\r\n"))}>Windows (CRLF)</Button>}</span></>}
          {cut && <><p>The last line has no line break after it</p><span><Button size="sm" onClick={then(lines.onEnd)}>Add one</Button></span></>}
        </div>}
      </div>
    </Popover>
  );
}
