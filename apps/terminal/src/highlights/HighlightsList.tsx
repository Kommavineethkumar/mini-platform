// The person's highlights in the order they are tried, with the ready-made ones they have not taken yet.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Dialog, EmptyPanel, Icon, IconButton, MenuItem, MenuSep, Popover, Segmented, Toggle } from "@mini/kit";
import { FILE_NAME, addRules, compile, duplicateRule, moveRule, readyLeft, saysOf, writeRules, type ReadySet, type Rule } from "./model";
import { Preview, Swatch, look, matchedWords } from "./Preview";
import { SAMPLE } from "./sample";
import type { SampleId } from "./HighlightsDialogs";
import type { HighlightsApp } from "./useHighlights";

export function SampleSwitch({ app, sample, setSample }: { app: HighlightsApp; sample: SampleId; setSample: (s: SampleId) => void }) {
  if (!app.yourLines) return <b class="hl-h">Preview</b>;
  return <Segmented kind="choice" label="Preview" value={sample} onChange={setSample} items={[{ value: "sample", label: "Example" }, { value: "yours", label: "Your terminal" }]} />;
}
export const sampleLines = (app: HighlightsApp, sample: SampleId): readonly string[] => (sample === "yours" && app.yourLines ? app.yourLines : SAMPLE);

export function HighlightsList({ app, sample, setSample, back, onEdit, onImport }: { app: HighlightsApp; sample: SampleId; setSample: (s: SampleId) => void; back: { focus?: string; said?: string }; onEdit: (r: Rule | null) => void; onImport: () => void }) {
  const { rules } = app, ready = app.state === "ready";
  const body = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [said, setSaid] = useState(back.said ?? "");
  const go = (id: string | undefined) => requestAnimationFrame(() => { (id && body.current?.querySelector<HTMLElement>(`[data-rule="${id}"] .hl-row`) || body.current?.closest<HTMLElement>("[role=dialog]")?.querySelector<HTMLElement>(".df .primary"))?.focus(); });
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, as it opens
  useEffect(() => { if (back.focus) go(back.focus); }, []);
  const left = readyLeft(rules), used = useMemo(() => rules.filter((r) => r.on && !app.isSlow(r.id)), [rules, app]);
  const lines = sampleLines(app, sample), { matched } = useMemo(() => look(used, lines), [used, lines]);
  const nameOf = (id: string) => app.profiles.find((p) => p.id === id)?.name ?? "";

  const change = async (fn: (l: Rule[]) => Rule[], words: string, focus?: string) => { if (await app.change(fn)) { setSaid(words); if (focus) go(focus); } };
  const take = (s: ReadySet) => void change((l) => addRules(l, s.rules), `Added ${s.label.toLowerCase()}`, s.rules[0]!.id);
  const act = (fn: (r: Rule, at: number) => void) => () => { const at = rules.findIndex((r) => r.id === menu?.id), r = rules[at]; setMenu(null); if (r) fn(r, at); };
  const remove = async (r: Rule, at: number) => { const next = rules[at + 1] ?? rules[at - 1]; setSaid(""); if (await app.remove(r.id)) go(next?.id); };
  const about = (r: Rule) => {
    const c = compile(r);
    if (!c.ok) return `Not used. ${c.why}`;
    if (app.isSlow(r.id)) return "Not used now: it took too long. Change it to try again.";
    return [saysOf(r), r.profiles.length ? `Only in ${r.profiles.map(nameOf).filter(Boolean).join(", ") || "a profile that is gone"}` : ""].filter(Boolean).join(" · ");
  };

  const offers = (
    <div class="hl-ready"><span class="hl-h" id="hl-ready">Ready-made</span>
      <ul aria-labelledby="hl-ready">{left.map((s) => (
        <li key={s.id}><button type="button" class="hl-offer" disabled={!ready} onClick={() => take(s)} aria-label={`Add ${s.label.toLowerCase()}. ${s.says}`}>
          <Icon name="plus" size={14} /><span><b>{s.label}</b><small>{s.says}</small></span><Swatch rule={s.rules[0]!} theme={app.theme} /></button></li>
      ))}</ul>
    </div>
  );
  return (
    <Dialog class="hl" title="Highlights" sub="Colour the words you look for in what your terminals print." width={680} onClose={app.close}
      footer={<>
        <Button icon="plus" disabled={!ready} onClick={() => onEdit(null)}>New highlight</Button>
        <span class="hl-gap" />
        <Button kind="primary" onClick={app.close}>Done</Button>
      </>}>
      <div class="hl-body" ref={body}>
        {app.state === "unavailable" && <p class="hl-problem" role="alert">Mini couldn’t read your highlights. Nothing was changed. <Button size="sm" onClick={() => void app.reload()}>Try again</Button></p>}
        {app.state === "loading" && <EmptyPanel size="compact" kind="loading" title="Reading your highlights" />}
        <p class="sr-only" role="status">{app.gone ? `Deleted ${app.gone.rule.name}` : said}</p>
        {ready && app.gone && (
          <div class="hl-said"><span>{`Deleted “${app.gone.rule.name}”`}</span>
            <Button size="sm" icon="undo" label={`Undo deleting ${app.gone.rule.name}`} onClick={() => void app.undoRemove().then((id) => { if (id) go(id); })}>Undo</Button></div>
        )}
        {ready && !!rules.length && (
          <ul class="hl-list" aria-label="Your highlights, the first one first">{rules.map((r) => {
            const bad = !compile(r).ok || app.isSlow(r.id);
            return (
              <li key={r.id} data-rule={r.id} data-off={r.on ? undefined : ""}>
                <Toggle label={`Use ${r.name}`} on={r.on} onChange={(on) => void change((l) => l.map((x) => (x.id === r.id ? { ...x, on } : x)), "")} />
                <button type="button" class="hl-row" onClick={() => onEdit(r)}>
                  <Swatch rule={r} theme={app.theme} />
                  <span class="hl-words"><b>{r.name}{r.tell && <span class="hl-tells"><Icon name="bell" size={12} />Tells you</span>}</b><small data-bad={bad ? "" : undefined}>{about(r)}</small></span>
                </button>
                <IconButton icon="more" label={`More for ${r.name}`} haspopup="menu" expanded={menu?.id === r.id} onClick={(e) => { const b = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ id: r.id, x: b.right - 200, y: b.bottom + 4 }); }} />
              </li>
            );
          })}</ul>
        )}
        {ready && !!left.length && offers}
        {ready && !!rules.length && (
          <section class="hl-preview" aria-label="Preview">
            <div class="hl-bar"><SampleSwitch app={app} sample={sample} setSample={setSample} /><span class="hl-count">{matchedWords(matched, lines.length)}</span></div>
            <Preview rules={used} lines={lines} theme={app.theme} label="How your highlights look" />
          </section>
        )}
        {ready && (
          <div class="hl-files">
            <Button size="sm" kind="ghost" icon="upload" onClick={onImport}>Import…</Button>
            {!!rules.length && <Button size="sm" kind="ghost" icon="download" onClick={() => app.save(FILE_NAME, writeRules(rules))}>Export</Button>}
            {rules.length > 1 && <small>Where two match the same words, the one higher up is used.</small>}
          </div>
        )}
      </div>
      {menu && (
        <Popover x={menu.x} y={menu.y} width={200} onClose={() => setMenu(null)} label={`More for ${rules.find((r) => r.id === menu.id)?.name ?? "this highlight"}`}>
          <MenuItem icon="edit" onClick={act((r) => onEdit(r))}>Edit…</MenuItem>
          {rules[0]?.id !== menu.id && <MenuItem icon="up" onClick={act((r, at) => void change((l) => moveRule(l, r.id, -1), `${r.name} is number ${at} now`, r.id))}>Move up</MenuItem>}
          {rules.at(-1)?.id !== menu.id && <MenuItem icon="down" onClick={act((r, at) => void change((l) => moveRule(l, r.id, 1), `${r.name} is number ${at + 2} now`, r.id))}>Move down</MenuItem>}
          <MenuItem icon="copy" onClick={act((r) => void change((l) => duplicateRule(l, r.id), `Made a copy of ${r.name}`, r.id))}>Duplicate</MenuItem>
          <MenuSep />
          <MenuItem icon="trash" danger onClick={act((r, at) => void remove(r, at))}>Delete</MenuItem>
        </Popover>
      )}
    </Dialog>
  );
}
