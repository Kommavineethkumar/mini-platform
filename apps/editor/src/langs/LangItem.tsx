// The language's name in the status bar: a press picks another one for this file. The list loads with the first press.
import { useRef, useState } from "preact/hooks";
import { lazyModule } from "../lazy";
import type { FileLines } from "./LangMenu";
import { kindLabel, type Lang } from "./names";

const LazyLangMenu = lazyModule(() => import("./LangMenu").then((m) => m.LangMenu));

/** `own`: the language the file's name or first line says. `title`: what else there is to say about how the file is kept. */
export function LangItem({ name, lang, own, title, lines, onPick }: { name: string; lang: Lang; own: () => Lang; title: string; lines: FileLines; onPick: (lang: Lang) => void }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  return <>
    <button ref={button} type="button" class="sb lang pick" aria-haspopup="dialog" aria-expanded={!!at} title={`Colours for this file. ${title}`}
      onClick={() => { const r = button.current?.getBoundingClientRect(); if (r) setAt(at ? null : { x: r.left, y: r.top }); }}>{kindLabel(name, lang)}</button>
    {at && <LazyLangMenu x={at.x} y={at.y} lang={lang} own={own()} lines={lines} onPick={onPick} onClose={() => { setAt(null); button.current?.focus(); }} />}
  </>;
}
