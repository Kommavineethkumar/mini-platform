// "From your work" at the end of the Add menu: what the person is working on right now, each row one press that adds one chip.
import { useEffect, useRef, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import type { Controller } from "../controller";
import { type Work, WorkLook } from "./look";

export function FromYourWork({ c, onDone, beside }: { c: Controller; onDone: () => void; beside?: ReadonlySet<string> }) {
  const look = useRef<WorkLook | null>(null);
  const [, setWork] = useState<Work>();
  useEffect(() => {
    const mine = new WorkLook(c, setWork);
    look.current = mine;
    setWork(mine.work);
    return () => { look.current = null; mine.close(); };
  }, [c]);
  const rows = look.current?.rows(beside) ?? [];
  if (!rows.length) return null;
  return (
    // biome-ignore lint/a11y/useSemanticElements: a group of a menu's rows; a fieldset is for a form
    <div role="group" aria-label="From your work" style={{ display: "contents" }}>
      <div class="menu-head" aria-hidden="true">From your work</div>
      {rows.map((r) => (
        <button key={r.id} type="button" role="menuitem" class="mrow" onClick={() => { void c.attachRead(r.kind, r.read); onDone(); }}>
          <span class="l"><Icon name={r.icon} size={14} />{r.label}</span>
          <span class="s" style={{ overflowWrap: "anywhere" }}>{r.sub}</span>
        </button>
      ))}
    </div>
  );
}
