// Settings › General › Quicklinks (P5): a compact editor for `palette.quicklinks`. Each row is a name and a URL;
// `{query}` in the URL is what you type after the name in ⌘K. Saved when a row is complete and valid.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, IconButton, formatShortcut } from "@mini/kit";
import { hasQuery, parseQuicklinks, QUICKLINK_URL_MAX, QUICKLINKS_KEY, safeUrl, type Quicklink } from "../../state/quicklinks";

export interface QuicklinksProps { value: unknown; save: (key: string, value: unknown) => Promise<void> }

type Draft = { title: string; url: string; icon?: string };

/** Problems with a draft row, or undefined when it can be saved. */
export function quicklinkError(d: Draft, all: readonly Draft[]): string | undefined {
  if (!d.title.trim() && !d.url.trim()) return undefined;
  if (!d.title.trim()) return `Give it a name to type in ${formatShortcut("Mod+K")}.`;
  if (!safeUrl(d.url)) return "Use a web address starting with https:// (or mailto:).";
  if (d.url.trim().length > QUICKLINK_URL_MAX) return "This address is too long. Use a shorter one.";
  if (all.filter((x) => x.title.trim().toLowerCase() === d.title.trim().toLowerCase()).length > 1) return "Two quicklinks share this name.";
  return undefined;
}

export function QuicklinksEditor({ value, save }: QuicklinksProps) {
  const [rows, setRows] = useState<Draft[]>(() => parseQuicklinks(value));
  const [status, setStatus] = useState("");
  const pendingName = useRef<{ row: Draft; opener: HTMLButtonElement }>();
  const nameField = useRef<HTMLInputElement>(null);
  const untouched = useRef(new WeakSet<Draft>());

  useLayoutEffect(() => {
    const pending = pendingName.current;
    if (!pending) return;
    pendingName.current = undefined;
    if (!rows.includes(pending.row)) return;
    const doc = pending.opener.ownerDocument;
    if (doc.hasFocus() && doc.activeElement === pending.opener && nameField.current?.isConnected) nameField.current.focus();
  }, [rows]);

  const commit = async (next: Draft[]) => {
    if (next.some((d) => quicklinkError(d, next))) return;
    const clean: Quicklink[] = parseQuicklinks(next.filter((d) => d.title.trim() && d.url.trim()));
    try { await save(QUICKLINKS_KEY, clean); setStatus(`Saved ${clean.length} ${clean.length === 1 ? "quicklink" : "quicklinks"}.`); }
    catch { setStatus("Mini could not save quicklinks."); }
  };
  const edit = (i: number, patch: Partial<Draft>) => setRows((r) => r.map((d, j) => (j === i ? { ...d, ...patch } : d)));
  const add = (e: MouseEvent) => {
    const row = { title: "", url: "" };
    const opener = e.currentTarget;
    if (e.detail === 0 && opener instanceof HTMLButtonElement && opener.ownerDocument.activeElement === opener) {
      // Auto-focus shouldn't make leaving a new, untouched row re-save the existing list.
      untouched.current.add(row);
      pendingName.current = { row, opener };
    }
    setRows((r) => [...r, row]);
  };
  const blur = (row: Draft) => { if (!untouched.current.has(row)) void commit(rows); };
  const remove = (i: number) => { const next = rows.filter((_, j) => j !== i); setRows(next); void commit(next); };

  return (
    <div class="ql-ed" role="group" aria-label="Quicklinks">
      {rows.map((d, i) => {
        const err = quicklinkError(d, rows);
        return (
          <div class="ql-row" key={i}>
            <input class="inp ql-t" ref={pendingName.current?.row === d ? nameField : undefined} value={d.title} placeholder="Name" aria-label={`Quicklink ${i + 1} name`} aria-invalid={!!err && !d.title.trim()}
              onInput={(e) => edit(i, { title: (e.target as HTMLInputElement).value })} onBlur={() => blur(d)} />
            <input class="inp ql-u mono" value={d.url} placeholder="https://example.com/search?q={query}" aria-label={`Quicklink ${i + 1} address`} aria-invalid={!!err && !!d.title.trim()}
              aria-describedby={err ? `ql-err-${i}` : undefined} spellcheck={false}
              onInput={(e) => edit(i, { url: (e.target as HTMLInputElement).value })} onBlur={() => blur(d)} onKeyDown={(e) => { if (e.key === "Enter") void commit(rows); }} />
            <IconButton icon="trash" label={`Remove ${d.title || "quicklink"}`} onClick={() => remove(i)} />
            {err ? <div class="hint ql-err" id={`ql-err-${i}`} role="alert">{err}</div>
              : d.url && <div class="hint ql-hint">{hasQuery(d.url) ? `Type "${d.title || "name"} something" in ${formatShortcut("Mod+K")}.` : `Type "${d.title || "name"}" in ${formatShortcut("Mod+K")}.`}</div>}
          </div>
        );
      })}
      <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-25)" }}>
        <Button size="sm" icon="plus" onClick={add}>Add quicklink</Button>
        <span class="muted" style={{ fontSize: "var(--fs-sm)" }} role="status" aria-live="polite">{status}</span>
      </div>
    </div>
  );
}
