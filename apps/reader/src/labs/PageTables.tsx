// The "Copy table" button by each table on a page of the page view (Labs, `labsCopyTable`), and with `labsTableMath` the figures
// pencilled under its columns (tablemath/Pencil.tsx). It shows while the pointer is on
// the table or the button has the focus, and always where there is no pointer to rest. A page is looked at once it has been
// near the view for a moment, so turning pages fast reads nothing.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import type { Rotation } from "../core";
import { lazyPanel } from "../lazyPanel";
import type { PdfDocument } from "../pdf";
import type { PageBox } from "../view/layout";
import { readTables, type PageTable } from "./tableReader";
import { turnBox } from "./tables";
import type { LabsApi } from "./useReaderLabs";

const Pencil = lazyPanel(() => import("../tablemath/Pencil").then((m) => m.Pencil));

const REST_MS = 250;
/** How far above a table the pointer still counts as on it, so the button can be reached. */
const REACH = 32;

export function PageTables({ api, doc, box, rotation, label }: { api: LabsApi; doc: PdfDocument; box: PageBox; rotation: Rotation; label: string }) {
  const [tables, setTables] = useState<PageTable[]>([]);
  const [on, setOn] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const { page } = box;
  useEffect(() => {
    let stop = false;
    setTables((was) => (was.length ? [] : was)); // another PDF's tables do not stay on this one while it is read
    const t = setTimeout(() => { readTables(doc, page).then((found) => { if (!stop) setTables(found); }, () => { /* a page that cannot be read has no button */ }); }, REST_MS);
    return () => { stop = true; clearTimeout(t); };
  }, [doc, page]);
  useEffect(() => {
    const pages = root.current?.closest<HTMLElement>(".pages");
    if (!pages) return;
    const move = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      const spot = [...(root.current?.querySelectorAll<HTMLElement>("[data-table]") ?? [])].find((el) => {
        const r = el.getBoundingClientRect();
        return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top - REACH && e.clientY <= r.bottom;
      });
      setOn(spot?.dataset.table ?? null);
    };
    const leave = () => setOn(null);
    pages.addEventListener("pointermove", move, { passive: true });
    pages.addEventListener("pointerleave", leave);
    return () => { pages.removeEventListener("pointermove", move); pages.removeEventListener("pointerleave", leave); };
  }, [tables.length > 0]);
  if (!tables.length) return null;
  return (
    <div ref={root} class="tbl-page" style={{ left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px` }}>
      {tables.map((t) => {
        const b = turnBox(t.box, rotation);
        return (
          <div key={t.id} class="tbl-spot" data-table={t.id} data-on={on === t.id ? "" : undefined}
            style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` }}>
            <Button size="sm" icon="grid" label={tables.length > 1 ? `Copy table ${t.nth} on page ${label}` : `Copy table on page ${label}`} onClick={() => api.tables.show(t)}>Copy table</Button>
          </div>
        );
      })}
      {api.on.tableMath && <Pencil api={api} tables={tables} box={box} rotation={rotation} label={label} />}
    </div>
  );
}
