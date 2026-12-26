import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Dialog, Kbd, formatShortcut } from "@mini/kit";
import { rank, type Candidate, type Ranked } from "../core/spotter";
import type { SurfaceProps } from "../services";
import { useDebounced } from "./hooks";
import { requestNav } from "./nav";
import { navFor, useCandidates } from "./spotterSources";
import type { SurfaceId } from "./surfaces";
import "./surfaces.css";

type Props = SurfaceProps & { open: boolean; onClose(): void; onOpenSurface(s: SurfaceId): void };

function Marked({ text, marks }: { text: string; marks: number[] }) {
  if (!marks.length) return <>{text}</>;
  const on = new Set(marks);
  return <>{[...text].map((ch, i) => (on.has(i) ? <mark>{ch}</mark> : ch))}</>;
}

export function Spotter(p: Props) {
  return p.open ? <SpotterDialog {...p} /> : null;
}

function SpotterDialog(p: Props) {
  const candidates = useCandidates(p.services);
  const [query, setQuery] = useState("");
  const [activeId, setActiveId] = useState<string | null>(null);
  const q = useDebounced(query, 120);
  const groups = useMemo(() => rank(q, candidates), [q, candidates]);
  const flat = useMemo(() => groups.flatMap((g) => g.items), [groups]);
  const list = useRef<HTMLDivElement>(null);
  // Results arrive in groups. Keep the picked row even when an earlier group adds rows.
  const at = Math.max(0, flat.findIndex((c) => c.id === activeId));

  useEffect(() => setActiveId(null), [q]);
  useEffect(() => { list.current?.querySelector("[aria-selected='true']")?.scrollIntoView?.({ block: "nearest" }); }, [at, flat]);

  // Opening goes to the thing; Ctrl/Cmd+Enter inspects what it is instead.
  const choose = (c: Candidate, inspect: boolean) => {
    const to = inspect ? undefined : navFor(c);
    if (to) { requestNav(to); p.onOpenSurface(to.surface); } else p.inspect(c.payload, c.title);
    p.onClose();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.isComposing || e.keyCode === 229) return; // Enter and the arrows belong to the input method while it is open
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (flat.length) {
        const next = flat[(at + (e.key === "ArrowDown" ? 1 : flat.length - 1)) % flat.length];
        setActiveId(next?.id ?? null);
      }
    } else if (e.key === "Enter" && flat[at]) {
      e.preventDefault();
      choose(flat[at], e.metaKey || e.ctrlKey);
    }
  };

  let index = -1;
  return (
    <Dialog label="Search everything" width={560} onClose={p.onClose}>
      <div class="sf sf-spot">
        <input class="inp" role="combobox" aria-expanded={flat.length > 0} aria-controls="sf-spot-list" aria-autocomplete="list" aria-label="Search everything"
          aria-activedescendant={flat.length ? `sf-spot-${at}` : undefined} placeholder="Search pages, examples, views, files, actions."
          value={query} onInput={(e) => setQuery((e.currentTarget as HTMLInputElement).value)} onKeyDown={onKeyDown} />
        <p role="status" class="sf-sr">{q.trim() ? (flat.length ? `${flat.length} results` : `Nothing matches “${q.trim()}”`) : ""}</p>
        <div ref={list} id="sf-spot-list" role="listbox" aria-label="Results" class="sf-spot-list">
          {groups.map((g) => (
            <div role="group" aria-labelledby={`sf-spot-g-${g.group}`}>
              <div id={`sf-spot-g-${g.group}`} class="sf-spot-head">{g.group}</div>
              {g.items.map((c: Ranked) => {
                const i = ++index;
                return (
                  <div key={c.id} id={`sf-spot-${i}`} role="option" class="sf-spot-opt" aria-selected={i === at} onClick={() => choose(c, false)}>
                    <span class="sf-opt-title"><Marked text={c.title} marks={c.marks} /></span>
                    {c.detail && <span class="sf-opt-sub">{c.detail}</span>}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        {q.trim() && flat.length === 0 && <p class="sf-muted">Nothing matches “{q.trim()}”</p>}
        <p class="sf-muted sf-spot-keys"><Kbd>Enter</Kbd> opens <Kbd>{formatShortcut("Mod+Enter")}</Kbd> inspects</p>
      </div>
    </Dialog>
  );
}
