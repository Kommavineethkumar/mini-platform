// Beside the list for a text tool: the result as it would be put in, before anything is pressed (textToolRows.ts).
import { useEffect, useState } from "preact/hooks";
import { Button, Icon } from "@mini/kit";
import type { TextRow, TextWay } from "./textToolRows";

/** A longer result is shown up to here. All of it is used. */
const SHOWN = 4_000;

function Qr({ text }: { text: string }) {
  const [qr, setQr] = useState<{ size: number; path: string } | null>(null);
  useEffect(() => {
    let live = true;
    void import("./qrPicture").then((m) => { if (live) setQr(m.qrPath(text)); }, () => {});
    return () => { live = false; };
  }, [text]);
  return (
    <div class="pal-tt-qr">
      {qr && <svg viewBox={`0 0 ${qr.size} ${qr.size}`} role="img" aria-label="The QR code" shape-rendering="crispEdges"><path d={qr.path} fill="currentColor" /></svg>}
    </div>
  );
}

const WHERE: Partial<Record<TextWay, string>> = { replace: "Takes the place of the selected text.", put: "Goes in where you were typing." };

export function TextToolDetail({ row, way, verb, onRun, onCopy, onAnother }: { row: TextRow; way: TextWay; verb: string; onRun: () => void; onCopy: () => void; onAnother: () => void }) {
  const out = row.out(), facts = row.facts?.() ?? [];
  if (!out.ok) return <div class="pal-tt"><p class="pal-tt-why"><Icon name={row.fill ? "info" : "warn"} size={14} /><span>{out.why}</span></p></div>;
  const text = out.text, long = text.length > SHOWN;
  const box = row.gives === "result" && !row.colour;
  const where = WHERE[way] ?? (row.part ? "Copies the result, since only part of the selection reached the command bar."
    : row.from === "selected" && row.gives === "result" ? "That text cannot be written over from here, so the result is copied." : null);
  return (
    <div class="lp-detail pal-tt" data-tool={row.tool}>
      {row.colour && <div class="pal-tt-swatch wide" style={{ "--tt-colour": row.colour }} role="img" aria-label={`The colour ${text}`} />}
      {row.gives === "qr" && <Qr text={text} />}
      {box && <div class={`mono-box pal-tt-out${row.code ? "" : " pal-clip-prose"}`} data-testid="pal-text-out">{long ? text.slice(0, SHOWN).replace(/[\uD800-\uDBFF]$/, "") : text}</div>}
      {long && box && <p class="muted pal-tt-line">This is the beginning. All of it is used.</p>}
      {facts.length > 0 && <dl>{facts.map((f) => <div key={f.label}><dt>{f.label}</dt><dd class="num">{f.value}</dd></div>)}</dl>}
      {out.note && <p class="muted pal-tt-line">{out.note}</p>}
      <div class="pal-tt-acts">
        <Button kind="primary" size="sm" onClick={onRun}>{verb}</Button>
        {way !== "copy" && <Button size="sm" icon="copy" onClick={onCopy}>{row.gives === "qr" ? "Copy the text" : "Copy"}</Button>}
        {row.again && <Button size="sm" icon="refresh" onClick={onAnother}>Make another</Button>}
      </div>
      {where && <p class="muted pal-tt-line">{where}</p>}
    </div>
  );
}
