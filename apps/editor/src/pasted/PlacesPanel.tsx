/** biome-ignore-all lint/a11y/useFocusableInteractive: a listbox with aria-activedescendant: the list keeps the focus, its rows never take it */
/** biome-ignore-all lint/a11y/useKeyWithClickEvents: every key is handled on the panel, from the list that has the focus */
// The places a pasted text names, in the look of Quick open: file by file, what the text says of each, Enter opens one. Without a
// text it is a field to paste one in. Closing it keeps the list in the status bar (PlacesStatus.tsx).
import { Fragment } from "preact";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, EmptyPanel, formatShortcut, Icon, IconButton, Kbd, Spinner, useExit, useFocusScope } from "@mini/kit";
import { fileIcon } from "../fileIcon";
import { useGiveBack } from "../keyboard";
import { basename, dirname } from "../paths";
import { noneWords, notes } from "./here";
import type { Places } from "./usePlaces";
import "./pasted.css";

export const countPlaces = (n: number) => `${n} ${n === 1 ? "place" : "places"}`;

export function PlacesPanel({ places, error, onRetry, held, onLibrary, onClose }: { places: Places; /** The folder could not be listed. */ error?: string; onRetry(): void; held?: string; onLibrary(): void; onClose(): void }) {
  const { asking, here } = places, list = here?.list ?? [];
  const [i, setI] = useState(places.at ?? 0), [text, setText] = useState("");
  const root = useRef<HTMLDivElement>(null), rows = useRef<HTMLDivElement>(null), field = useRef<HTMLTextAreaElement>(null), id = useId();
  useExit(root);
  useFocusScope(root, { trap: true, autofocus: false, restore: false });
  useGiveBack(root);
  const has = list.length > 0;
  useLayoutEffect(() => { (field.current ?? rows.current ?? root.current)?.focus({ preventScroll: true }); }, [asking, has]);
  useEffect(() => { rows.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" }); }, [i, has]);

  const key = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); return; }
    if (asking) { if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && text.trim()) { e.preventDefault(); places.read(text); } return; }
    if (e.target !== rows.current) return;
    const page = Math.max(1, Math.floor((rows.current?.clientHeight ?? 280) / 28) - 1), last = list.length - 1;
    const to = e.key === "ArrowDown" ? i + 1 : e.key === "ArrowUp" ? i - 1 : e.key === "PageDown" ? i + page : e.key === "PageUp" ? i - page : e.key === "Home" ? 0 : e.key === "End" ? last : null;
    if (to !== null) { e.preventDefault(); setI(Math.max(0, Math.min(last, to))); }
    else if (e.key === "Enter") { e.preventDefault(); if (!e.repeat) places.goTo(i); }
  };
  // Another text pasted over the list is read in its place.
  const paste = (e: ClipboardEvent) => { const t = e.clipboardData?.getData("text/plain") ?? ""; if (t.trim()) { e.preventDefault(); places.read(t); } };

  const title = asking ? "Paste an error" : !here ? "Reading the text" : has ? `${countPlaces(list.length)} from ${places.source}` : `Nothing to open from ${places.source}`;
  const said = here && has ? notes(here) : [];
  return (
    <>
      <div class="qo-scrim" aria-hidden="true" onClick={onClose} />
      <div ref={root} class="qo pasted" role="dialog" aria-label={asking ? "Paste an error" : "Places in the text"} tabIndex={-1} onKeyDown={key} onPaste={paste}>
        <div class="pasted-head"><h2>{title}</h2><IconButton icon="x" size={14} label="Close" onClick={onClose} /></div>
        {asking ? (
          <div class="pasted-ask">
            <textarea ref={field} class="inp" rows={6} spellcheck={false} aria-label="Error, trace or log" placeholder="Paste an error, a trace or a log" value={text} onInput={(e) => setText(e.currentTarget.value)} />
            <div class="pasted-go"><p>The files it names open at the right line. The text stays in the Editor.</p><Button kind="primary" size="sm" disabled={!text.trim()} onClick={() => places.read(text)}>Find the places</Button></div>
          </div>
        ) : held ? <EmptyPanel size="compact" icon="lock" title={held} attrs={{ "data-access-taken": "places" }} action={{ label: "Open in Library", onClick: onLibrary }} />
          : error ? <EmptyPanel size="compact" kind="error" title="Could not look through your files" body={error} action={{ label: "Try again", icon: "refresh", onClick: onRetry }} />
            : !here ? <p class="pasted-wait" role="status"><Spinner size={14} color="var(--muted)" />Looking for the files it names…</p>
              : !has ? <EmptyPanel size="compact" icon="file" title={noneWords(here)} action={{ label: "Paste something else", onClick: places.ask }} />
                : (
                  // biome-ignore lint/a11y/noNoninteractiveTabindex: the listbox has the keyboard, with the row it is on in aria-activedescendant
                  <div ref={rows} class="qo-list" role="listbox" tabIndex={0} aria-label={title} aria-activedescendant={`${id}-${i}`}>
                    {list.map((p, n) => {
                      const more = here.others.get(p.file);
                      return <Fragment key={n}>
                        {p.file !== list[n - 1]?.file && <div class="pasted-file" role="presentation" title={p.file}>
                          <Icon name={fileIcon(basename(p.file))} size={14} /><b>{basename(p.file)}</b>{dirname(p.file) && <span class="d"><bdi>{dirname(p.file)}</bdi></span>}
                          {more && <span class="pasted-more">{more === 1 ? "or another file with this name" : `or one of ${more} others with this name`}</span>}
                        </div>}
                        <div class="res" role="option" id={`${id}-${n}`} aria-selected={n === i} aria-label={`${basename(p.file)}, line ${p.line}${p.words ? `: ${p.words}` : ""}`} title={p.words || undefined} onMouseMove={() => setI(n)} onClick={() => places.goTo(n)}>
                          <span class="pasted-line num">Line {p.line}</span><span class="n">{p.words}</span>
                          {n === places.at && <span class="at">Opened</span>}
                        </div>
                      </Fragment>;
                    })}
                  </div>
                )}
        {said.length > 0 && <p class="pasted-notes">{said.join(" ")}</p>}
        {has && !asking && !held && <div class="qo-foot"><Kbd>↑↓</Kbd> move <Kbd>{formatShortcut("Enter")}</Kbd> open <Kbd>{formatShortcut(places.hasKey ? "F8" : "Alt+F8")}</Kbd> next one <Kbd>esc</Kbd> close</div>}
      </div>
    </>
  );
}
