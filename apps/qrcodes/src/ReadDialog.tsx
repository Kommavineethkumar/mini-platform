// A picture of a code, read here: what it holds in plain words, and what can be done with it. Nothing opens, joins, calls or pays by
// itself: a code on a wall does that on a phone before anyone has seen where it leads.
import { Button, Dialog, ErrorNote, Icon, KindTile, Spinner } from "@mini/kit";
import { copyText } from "@mini/kit/src/copyText";
import { banknoteGlyph, wifiGlyph } from "@mini/kit/src/parts/homeGlyphs";
import { useEffect, useRef, useState } from "preact/hooks";
import { explain, openPicture } from "./api";
import { type Fields, KIND_ICONS, KIND_TONES, type Kind, partToCopy } from "./core";
import { type Meaning, meaningOf } from "./meaning";
import { readPicture } from "./reader";

export interface Found { text: string; meaning: Meaning }
const OTHER_ICONS = { event: "cal", place: "pin", key: "lock", money: "bag" } as const;
type Now = { at: "asking" } | { at: "reading" } | { at: "nothing" } | { at: "found"; all: Found[] };

/** The picture in what was dropped or pasted, if there is one. */
export const pictureIn = (from: DataTransfer | null | undefined): File | undefined => [...(from?.files ?? [])].find((f) => f.type.startsWith("image/"));

export function ReadDialog({ start, onMake, onSay, onFail, onClose }: { /** A picture that is there already: pasted, or dropped on the page. */ start?: File; onMake: (kind: Kind, fields: Fields) => void; onSay: (w: string) => void; onFail: (w: string) => void; onClose: () => void }) {
  const [now, setNow] = useState<Now>({ at: "asking" }), [error, setError] = useState(""), [over, setOver] = useState(false), file = useRef<HTMLInputElement>(null), turn = useRef(0), box = useRef<HTMLDivElement>(null);
  const read = async (f: File | undefined) => {
    if (!f) return;
    const mine = ++turn.current;
    setNow({ at: "reading" }); setError("");
    try {
      const all = (await readPicture(await openPicture(f))).map((text) => ({ text, meaning: meaningOf(text) }));
      if (mine === turn.current) setNow(all.length ? { at: "found", all } : { at: "nothing" });
    } catch (e) { if (mine === turn.current) { setNow({ at: "asking" }); setError(explain(e)); } }
  };
  useEffect(() => { void read(start); }, [start]);
  useEffect(() => {
    const paste = (e: ClipboardEvent) => { const f = pictureIn(e.clipboardData); if (f) { e.preventDefault(); e.stopPropagation(); void read(f); } };
    document.addEventListener("paste", paste, true);
    return () => { turn.current++; document.removeEventListener("paste", paste, true); };
  }, []);
  // What was found takes the place of the button that was pressed: the keyboard goes along.
  useEffect(() => { if (now.at === "found") box.current?.querySelector<HTMLElement>(".found")?.focus(); }, [now.at]);
  const choose = () => file.current?.click();
  const found = now.at === "found" ? now.all : [];
  return (
    <Dialog title={found.length > 1 ? `${found.length} codes in this picture` : "Read a code"} width={480} onClose={onClose}
      footer={<><Button onClick={onClose}>Close</Button>{now.at === "found" && <Button icon="image" onClick={choose}>Another picture…</Button>}</>}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a place to drop a picture on; the button inside does the same from the keyboard */}
      <div ref={box} class={`read${over ? " over" : ""}`} data-own-drop
        onDragOver={(e) => { if (e.dataTransfer?.types.includes("Files")) { e.preventDefault(); setOver(true); } }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false); }}
        onDrop={(e) => { e.preventDefault(); setOver(false); const f = pictureIn(e.dataTransfer); if (f) void read(f); else setError("That is not a picture. Drop a photo or a screenshot of a code."); }}>
        <input ref={file} type="file" hidden aria-label="Picture with a code" accept="image/*" onChange={(e) => { const from = e.currentTarget; void read(from.files?.[0]); from.value = ""; }} />
        <ErrorNote error={error} />
        {now.at !== "found" && (
          <div class="read-place" aria-busy={now.at === "reading"}>
            {now.at === "reading" ? <><Spinner size={24} /><p role="status">Reading the picture…</p></> : <>
              <Icon name="qr" size={32} />
              <p role="status">{now.at === "nothing" ? "No code was found in this picture. Try a sharper one, taken straight from the front, with the whole code in it." : "Drop a photo or a screenshot here, or paste one."}</p>
              <Button kind="primary" icon="image" onClick={choose}>{now.at === "nothing" ? "Another picture…" : "Choose a picture…"}</Button>
              <p class="qr-note">The picture stays on this computer, and nothing opens by itself.</p>
            </>}
          </div>
        )}
        {found.map((f, i) => <Result key={i} found={f} first={i === 0} alone={found.length === 1} onMake={onMake} onSay={onSay} onFail={onFail} />)}
      </div>
    </Dialog>
  );
}

function Result({ found: { text, meaning: m }, first, alone, onMake, onSay, onFail }: { found: Found; first: boolean; /** The only one, so its link may be the main thing to press. */ alone: boolean; onMake: (kind: Kind, fields: Fields) => void; onSay: (w: string) => void; onFail: (w: string) => void }) {
  const [shown, setShown] = useState(false), secret = m.facts.some((f) => f.secret), part = partToCopy(m.kind, m.fields);
  const copy = async (what: string) => { if (await copyText(what)) onSay("Copied."); else onFail("This window could not copy."); };
  return (
    <section class="found" aria-label={m.title} tabIndex={first ? -1 : undefined}>
      <header><KindTile icon={m.other ? OTHER_ICONS[m.other] : KIND_ICONS[m.kind]} glyph={m.other ? undefined : m.kind === "wifi" ? wifiGlyph : m.kind === "upi" ? banknoteGlyph : undefined} tone={KIND_TONES[m.kind]} /><h3 dir="auto">{m.title}</h3></header>
      {m.warnings.length > 0 && <ul class="careful">{m.warnings.map((w) => <li key={w}><Icon name="warn" size={14} />{w}</li>)}</ul>}
      <dl>{m.facts.map((f) => <div key={f.label}><dt>{f.label}</dt><dd dir="auto">{f.secret && !shown ? "••••••••" : f.value}</dd></div>)}</dl>
      <div class="qr-acts">
        {m.link && <a class={`btn${m.warnings.length || !alone ? "" : " primary"}`} href={m.link} target="_blank" rel="noopener noreferrer">Open the link</a>}
        {secret && <Button icon={shown ? "eyeoff" : "eye"} onClick={() => setShown(!shown)}>{shown ? "Hide" : "Show"}</Button>}
        <Button icon="copy" onClick={() => void copy(part?.text ?? text)}>{part?.label ?? "Copy the text"}</Button>
        <Button icon="qr" onClick={() => { if (m.whole) onMake("text", { text }); else onMake(m.kind, m.fields); }}>Make this code again</Button>
      </div>
    </section>
  );
}
