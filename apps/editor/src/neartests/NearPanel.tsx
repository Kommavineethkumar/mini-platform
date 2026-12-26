/** biome-ignore-all lint/a11y/useFocusableInteractive: a listbox with aria-activedescendant: the list keeps the focus, its rows never take it */
/** biome-ignore-all lint/a11y/useKeyWithClickEvents: every key is handled on the list, which has the focus */
/** biome-ignore-all lint/a11y/noStaticElementInteractions: a press beside the list puts it away; Escape does it from the keyboard */
// The short list when several tests (or files) fit, and what is said when there is none, with the way to have some written.
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { Button, EmptyPanel, formatShortcut, Icon, Kbd, useExit, useFocusScope } from "@mini/kit";
import { fileIcon } from "../fileIcon";
import { basename, dirname } from "../paths";
import { useGiveBack } from "../keyboard";
import type { Place } from "./find";
import { MAX_READ } from "./uses";
import type { NearDesk } from "./desk";
import type { NearTests } from "./useNearTests";
import "./neartests.css";

/** Rows shown before the rest is asked for. */
const FIRST = 8;
const WHY: Record<"tests" | "code", Record<Place["why"], string>> = {
  tests: { name: "Named after it", uses: "Imports it", folder: "Same folder", inside: "In this file" },
  code: { name: "Same name", uses: "Imported here", folder: "Same folder", inside: "In this file" },
};

export function NearPanel({ near: { panel, desk } }: { near: NearTests }) {
  const act = (fn: (d: NearDesk) => void) => { void desk().then(fn); }, close = () => act((d) => d.close());
  const p = panel, [i, setI] = useState(0), [all, setAll] = useState(false);
  const root = useRef<HTMLDivElement>(null), list = useRef<HTMLDivElement>(null), id = useId();
  useFocusScope(root, { trap: true, autofocus: false, restore: false });
  useGiveBack(root);
  useExit(root);
  const some = !!p?.side.places.length;
  useEffect(() => { (list.current ?? root.current?.querySelector<HTMLElement>("button"))?.focus(); }, []);
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" }); }, [i, all]);
  if (!p) return null;
  const { side, from } = p, name = basename(from.path), tests = side.to === "tests", rows = all ? side.places : side.places.slice(0, FIRST), left = side.places.length - rows.length, count = rows.length + (left ? 1 : 0);
  const title = some ? (tests ? `Tests for ${name}` : `What ${name} tests`) : tests ? `No test found for ${name}` : `Could not tell what ${name} tests`;
  const cut = side.cut ? `This folder is very big: only the ${MAX_READ} nearest test files were looked at.` : "";
  const pick = (n: number) => { const r = rows[n]; if (r) act((d) => d.pick(r.path)); else if (left) setAll(true); };
  const key = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (e.target !== list.current) return;
    const to = e.key === "ArrowDown" ? Math.min(count - 1, i + 1) : e.key === "ArrowUp" ? Math.max(0, i - 1) : e.key === "Home" ? 0 : e.key === "End" ? count - 1 : null;
    if (to !== null) { e.preventDefault(); setI(to); } else if (e.key === "Enter" && !e.repeat) { e.preventDefault(); pick(i); }
  };
  return <>
    <div class="qo-scrim" onClick={close} />
    <div ref={root} class="qo near-pick" role="dialog" aria-label={title} onKeyDown={key}>
      {some ? <>
        <div class="qo-in"><h2>{title}</h2></div>
        <div ref={list} class="qo-list" role="listbox" tabIndex={0} aria-label={title} aria-activedescendant={`${id}-${i}`}>
          {rows.map((r, n) => (
            <div key={r.path} id={`${id}-${n}`} class="res" role="option" aria-selected={n === i} title={r.path} onMouseMove={() => setI(n)} onClick={() => pick(n)}>
              <Icon name={fileIcon(basename(r.path))} size={13} /><span class="n">{basename(r.path)}</span>{dirname(r.path) && <span class="d"><bdi>{dirname(r.path)}</bdi></span>}<span class="at">{WHY[side.to][r.why]}</span>
            </div>
          ))}
          {left > 0 && <div id={`${id}-${rows.length}`} class="res" role="option" aria-selected={i === rows.length} onMouseMove={() => setI(rows.length)} onClick={() => setAll(true)}><Icon name="more" size={13} /><span class="n">{left.toLocaleString("en-US")} more</span></div>}
        </div>
      </> : <EmptyPanel size="compact" icon="search" title={title} body={cut || (tests ? "Looked by name, and in what this project's tests import." : "No file has its name, and it imports none of this folder.")} />}
      {tests && !some && <div class="near-ask"><Button kind="primary" icon="agent" onClick={() => act((d) => d.write([from.path]))}>Ask the Agent to write tests for it</Button><p>It opens in the Agent's box, for you to read and send.</p></div>}
      <div class="qo-foot">{some && <><Kbd>↑↓</Kbd> move <Kbd>{formatShortcut("Enter")}</Kbd> open </>}<Kbd>esc</Kbd> close{some && cut && <span>{cut}</span>}</div>
    </div>
  </>;
}
