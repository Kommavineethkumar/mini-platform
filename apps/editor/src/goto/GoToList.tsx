/** biome-ignore-all lint/a11y/useFocusableInteractive: a listbox with aria-activedescendant: the list keeps the focus, its rows never take it */
/** biome-ignore-all lint/a11y/useKeyWithClickEvents: every key is handled on the panel, from the list that has the focus */
// Go to where a name is defined (Labs, `labsGoTo`): the list for a name with several places that could define it, the likeliest
// first, in the look of Find in files.
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Icon, Kbd, formatShortcut, useFocusScope } from "@mini/kit";
import { fileIcon } from "../fileIcon";
import { useGiveBack } from "../keyboard";
import { basename, dirname } from "../paths";
import type { Place } from "./find";
import type { Several } from "./useGoTo";

export function GoToList({ found, onPick, onClose }: { found: Several; onPick(p: Place): void; onClose(): void }) {
  const [i, setI] = useState(0), root = useRef<HTMLDivElement>(null), list = useRef<HTMLDivElement>(null), id = useId();
  const { places, name, partial } = found;
  useFocusScope(root, { trap: true, autofocus: false, restore: false });
  useGiveBack(root);
  useLayoutEffect(() => { list.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" }); }, [i]);
  const key = (e: KeyboardEvent) => {
    if (e.defaultPrevented) return;
    const last = places.length - 1, to = e.key === "ArrowDown" ? i + 1 : e.key === "ArrowUp" ? i - 1 : e.key === "PageDown" ? i + 8 : e.key === "PageUp" ? i - 8 : e.key === "Home" ? 0 : e.key === "End" ? last : null;
    if (to !== null) { e.preventDefault(); setI(Math.max(0, Math.min(last, to))); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); }
    else if (e.key === "Enter") { e.preventDefault(); const p = places[i]; if (p && !e.repeat) onPick(p); }
  };
  return (
    <>
      <div class="qo-scrim" aria-hidden="true" onClick={onClose} />
      <div ref={root} class="qo fif goto" role="dialog" aria-label={`Where “${name}” is defined`} tabIndex={-1} onKeyDown={key}>
        <div class="qo-in"><Icon name="search" size={14} /><h2 title={name}>Where “{name}” is defined</h2></div>
        <div class="fif-status" role="status">{places.length} places. These are best guesses, the likeliest first.{partial && " Not every file could be searched."}</div>
        <div ref={list} class="qo-list" id={id} role="listbox" aria-label="Places" tabIndex={0} aria-activedescendant={`${id}-${i}`}>
          {places.map((p, n) => {
            const file = basename(p.path), dir = dirname(p.path);
            return (
              <div key={`${p.path}:${p.line}`} id={`${id}-${n}`} class="goto-row" role="option" aria-selected={n === i} aria-label={`${p.text}, ${p.path} line ${p.line}`} title={`${p.path}, line ${p.line}`} onMouseMove={() => { if (n !== i) setI(n); }} onClick={() => onPick(p)}>
                <span class="tx">{p.text}</span>
                <span class="at"><Icon name={fileIcon(file)} size={12} /><span class="n">{file}</span><span class="d"><bdi>{dir}</bdi></span><span class="num">Line {p.line}</span></span>
              </div>
            );
          })}
        </div>
        <div class="qo-foot"><Kbd>↑↓</Kbd> move <Kbd>{formatShortcut("Enter")}</Kbd> open <Kbd>esc</Kbd> close</div>
      </div>
    </>
  );
}
