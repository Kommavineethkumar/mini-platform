// "From your work" at the end of the Add menu: what the person is working on right now, each row one press that adds one chip.
import { useEffect, useRef, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import type { Controller } from "../controller";
import { WorkLook, type WorkRow } from "./look";

export function FromYourWork({ c, onDone }: { c: Controller; onDone: () => void }) {
  const look = useRef<WorkLook | null>(null);
  const [rows, setRows] = useState<WorkRow[]>([]);
  useEffect(() => {
    let mine: WorkLook | null = null;
    const show = () => { if (mine) setRows(mine.rows()); };
    mine = new WorkLook(c, show);
    look.current = mine;
    show();
    return () => { look.current = null; mine?.close(); };
  }, [c]);
  if (!rows.length) return null;
  return (
    // biome-ignore lint/a11y/useSemanticElements: a group of a menu's rows; a fieldset is for a form
    <div role="group" aria-label="From your work" style={{ display: "contents" }}>
      <div class="menu-head" aria-hidden="true">From your work</div>
      {rows.map((r) => (
        <button key={r.id} type="button" role="menuitem" class="mrow" onClick={() => { void c.attachRead(r.kind, r.read); onDone(); }}>
          <span class="l"><Icon name={r.icon} size={13} />{r.label}</span>
          <span class="s" style={{ overflowWrap: "anywhere" }}>{r.sub}</span>
        </button>
      ))}
    </div>
  );
}
