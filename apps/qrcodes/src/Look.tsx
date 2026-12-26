// How the code looks: colours, squares, corners, the middle and the words under it. Everything shows at once in the code beside it.
import { Button, ColorField, Disclosure, Field, RadioGroup, Segmented } from "@mini/kit";
import { useRef, useState } from "preact/hooks";
import { explain, smallPicture } from "./api";
import { BLACK, type Corners, type Design, designOf, type Shape, type Sign, SIGN_NAMES, SIGNS, WHITE, WORDS_MAX } from "./design";
import { Picture, type Shown } from "./Picture";

interface Pair { name: string; ink: string; inkEnd?: string; paper: string }
/** Pairs that a phone reads well, in print too: the tests hold each of them to it. */
export const PAIRS: readonly Pair[] = [
  { name: "Black on white", ink: BLACK, paper: WHITE },
  { name: "Blue", ink: "#1e40af", paper: WHITE }, // style-ok: colours of a printed code
  { name: "Green", ink: "#14532d", paper: "#f0fdf4" }, // style-ok: colours of a printed code
  { name: "Wine", ink: "#831843", paper: "#fff1f2" }, // style-ok: colours of a printed code
  { name: "Coffee", ink: "#4a2c17", paper: "#fbf3e4" }, // style-ok: colours of a printed code
  { name: "Evening", ink: "#4c1d95", inkEnd: "#be123c", paper: WHITE }, // style-ok: colours of a printed code
  { name: "Sea", ink: "#1e3a8a", inkEnd: "#0f766e", paper: "#f0f9ff" }, // style-ok: colours of a printed code
  { name: "Fire", ink: "#7f1d1d", inkEnd: "#b45309", paper: "#fffbeb" }, // style-ok: colours of a printed code
];
const SIGN_WORDS: Record<Sign, string> = { wifi: "Wi-Fi", heart: "Heart", star: "Star", person: "Person", phone: "Phone", mail: "Letter", cup: "Cup", money: "Rupee" };
const SHAPE_ITEMS: { value: Shape; label: string }[] = [{ value: "square", label: "Square" }, { value: "round", label: "Rounded" }, { value: "dots", label: "Dots" }];
const CORNER_ITEMS: { value: Corners; label: string }[] = [{ value: "square", label: "Square" }, { value: "round", label: "Rounded" }, { value: "circle", label: "Round" }];

export function Look({ design, code, onChange, onFail }: { design?: Design; /** The code as it is now, for a narrow window, where the large one is out of sight below. */ code: Shown | null; onChange: (d: Design | undefined) => void; onFail: (words: string) => void }) {
  const d = design ?? {}, ink = d.ink ?? BLACK, paper = d.paper ?? WHITE, file = useRef<HTMLInputElement>(null);
  const pair = PAIRS.find((p) => p.ink === ink && p.paper === paper && p.inkEnd === d.inkEnd), [own, setOwn] = useState(!pair);
  /** The picture that was chosen last stays at hand while another middle is tried. */
  const [held, setHeld] = useState(d.picture);
  const set = (part: Design) => { try { onChange(designOf({ ...d, ...part })); } catch (e) { onFail(explain(e)); } };
  const take = async (f: File | undefined) => {
    if (!f) return;
    try { const picture = await smallPicture(f); setHeld(picture); set({ picture, sign: undefined }); } catch (e) { onFail(explain(e)); }
  };
  const picture = d.picture ?? held, custom = own || !pair;
  return (
    <Disclosure title="Colours and shape" sub={design ? "Your own look" : undefined} defaultOpen={!!design} class="look">
      <div class="look-parts">
        {code && <div class="look-live" aria-hidden="true"><Picture code={code} label="" /></div>}
        <div class="look-part">
          <h3 id="look-colours">Colours</h3>
          <RadioGroup labelledBy="look-colours" class="tiles">
            {PAIRS.map((p) => (
              <button key={p.name} type="button" role="radio" class="tile" aria-checked={!custom && p === pair} aria-label={p.name} title={p.name} style={{ background: p.paper }} onClick={() => { setOwn(false); set({ ink: p.ink, inkEnd: p.inkEnd, paper: p.paper }); }}>
                <span style={{ background: p.inkEnd ? `linear-gradient(135deg, ${p.ink}, ${p.inkEnd})` : p.ink }} />
              </button>
            ))}
            <button type="button" role="radio" class="tile words" aria-checked={custom} onClick={() => setOwn(true)}>Your own</button>
          </RadioGroup>
          {custom && (
            <div class="own">
              <ColorField label="Squares" value={ink} showValue={false} onInput={(v) => set({ ink: v })} />
              <ColorField label="Running into" value={d.inkEnd ?? ink} showValue={false} onInput={(v) => set({ inkEnd: v })} />
              <ColorField label="Paper" value={paper} showValue={false} onInput={(v) => set({ paper: v })} />
            </div>
          )}
        </div>
        <div class="look-part"><h3>Shape</h3><Segmented label="Shape of the squares" kind="choice" value={d.shape ?? "square"} onChange={(shape) => set({ shape })} items={SHAPE_ITEMS} /></div>
        <div class="look-part"><h3>Corner marks</h3><Segmented label="Corner marks" kind="choice" value={d.corners ?? "square"} onChange={(corners) => set({ corners })} items={CORNER_ITEMS} /></div>
        <div class="look-part">
          <h3 id="look-middle">In the middle</h3>
          <RadioGroup labelledBy="look-middle" class="tiles">
            <button type="button" role="radio" class="tile words" aria-checked={!d.sign && !d.picture} onClick={() => set({ sign: undefined, picture: undefined })}>Nothing</button>
            {SIGN_NAMES.map((s) => (
              <button key={s} type="button" role="radio" class="tile" aria-checked={d.sign === s} aria-label={SIGN_WORDS[s]} title={SIGN_WORDS[s]} onClick={() => set({ sign: s, picture: undefined })}>
                <svg viewBox="0 0 24 24" aria-hidden="true">{SIGNS[s].map((line) => <path key={line} d={line} />)}</svg>
              </button>
            ))}
            {picture && <button type="button" role="radio" class="tile" aria-checked={!!d.picture} aria-label="Your picture" title="Your picture" onClick={() => set({ picture, sign: undefined })}><img src={picture} alt="" /></button>}
          </RadioGroup>
          <Button size="sm" icon="image" onClick={() => file.current?.click()}>{picture ? "Another picture…" : "Your picture…"}</Button>
          <input ref={file} type="file" hidden aria-label="Picture for the middle" accept="image/png,image/jpeg,image/webp,image/svg+xml,image/gif" onChange={(e) => { const box = e.currentTarget; void take(box.files?.[0]); box.value = ""; }} />
        </div>
        <Field label="Words under the code (optional)" value={d.words ?? ""} placeholder="Scan me" onInput={(words) => onChange(withWords(d, words))} />
        {design && <div><Button size="sm" kind="ghost" icon="undo" onClick={() => { setOwn(false); onChange(undefined); }}>Back to plain black and white</Button></div>}
      </div>
    </Disclosure>
  );
}
/** While someone types, a space at the end stays: the next word is on its way. */
function withWords(d: Design, words: string): Design | undefined {
  const clean = designOf({ ...d, words: [...words].slice(0, WORDS_MAX).join("") });
  return words.trim() ? { ...clean, words: [...words].slice(0, WORDS_MAX).join("") } : clean;
}
