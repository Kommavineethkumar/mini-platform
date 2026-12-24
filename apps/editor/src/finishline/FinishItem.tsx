// Suggestions as you write (Labs, `labsFinishLine`), in the status bar: what the suggestions come from, and the choice behind it.
import { MenuItem, MenuSep, Popover } from "@mini/kit/src/components";
import { modelKey, textModels, type TextModel } from "@mini/kit/src/askModel";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Finish } from "./useFinishLine";
import { costWords } from "./model";

/** The most models listed: the rest are in Settings, where one can be made the default. */
const MOST = 6;

export function FinishItem({ finish }: { finish: Finish }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null), button = useRef<HTMLButtonElement>(null);
  const { chosen, model, paused } = finish, from = chosen.model === null ? "words here" : model?.name ?? "your model";
  return <>
    <button ref={button} type="button" class="sb pick finish" data-paused={paused ? "" : undefined} aria-haspopup="menu" aria-expanded={!!at} title={paused ? `${from} did not answer, so it is not asked any more` : `Suggestions as you write come from ${chosen.model === null ? "the words that are here already" : from}`}
      onClick={() => { const r = button.current?.getBoundingClientRect(); if (r) setAt(at ? null : { x: r.left, y: r.top }); }}>{paused ? "Suggestions paused" : `Suggestions: ${from}`}</button>
    {at && <FinishMenu finish={finish} x={at.x} y={at.y} onClose={() => { setAt(null); button.current?.focus(); }} />}
  </>;
}

function FinishMenu({ finish, x, y, onClose }: { finish: Finish; x: number; y: number; onClose(): void }) {
  const [models, setModels] = useState<TextModel[] | null>(null), { chosen, paused } = finish;
  useEffect(() => { let live = true; void finish.catalog().then((c) => { if (live) setModels(textModels(c)); }, () => { if (live) setModels([]); }); return () => { live = false; }; }, []);
  const pick = (m: TextModel | null) => { finish.pick(m); onClose(); }, own = models?.find((m) => modelKey(m) === chosen.model), shown = models?.slice(0, MOST) ?? [];
  return (
    <Popover x={x} y={y - 6} up width={320} label="Finish the line with" onClose={onClose}>
      {paused && <><MenuItem icon="refresh" sub="It did not answer three times in a row" onClick={() => { finish.again(); onClose(); }}>Try again</MenuItem><MenuSep /></>}
      <p class="menu-says" aria-hidden="true">Finish the line with</p>
      <MenuItem check={chosen.model === null} sub="Nothing is sent, no model is asked" onClick={() => pick(null)}>Words from this project</MenuItem>
      {(own && !shown.includes(own) ? [own, ...shown] : shown).map((m) => <MenuItem key={modelKey(m)} check={chosen.model === modelKey(m)} onClick={() => pick(m)}>{m.name}</MenuItem>)}
      {models?.length === 0 && <MenuItem icon="settings" sub="Add one there to pick it here" onClick={() => { finish.openModels(); onClose(); }}>Open Settings › Models</MenuItem>}
      {!!models?.length && <p class="menu-says finish-says">{`A model gets up to 40 lines above the caret and 12 below. Values that look like passwords or keys are taken out, and files that may hold some are left alone. ${costWords(finish.asked())}`}</p>}
    </Popover>
  );
}
