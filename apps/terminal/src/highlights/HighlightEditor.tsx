// One highlight: what to look for, how it looks and whether to be told. The preview follows every key, and says in words what it found.
import { useMemo, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, Disclosure, Field, Fieldset, Segmented } from "@mini/kit";
import { Painter } from "./paint";
import { COLORS, COLOR_WORDS, FIND_MAX, LOOKS, NAME_MAX, addRules, compile, nameFor, type Rule } from "./model";
import { Preview, look, matchedWords } from "./Preview";
import { SampleSwitch, sampleLines } from "./HighlightsList";
import type { SampleId } from "./HighlightsDialogs";
import type { HighlightsApp } from "./useHighlights";

export function HighlightEditor({ app, start, fresh, sample, setSample, onDone }: { app: HighlightsApp; start: Rule; fresh: boolean; sample: SampleId; setSample: (s: SampleId) => void; onDone: (id?: string) => void }) {
  // A name that was only what it looks for goes on following that.
  const [r, setR] = useState<Rule>(() => ({ ...start, name: start.name === nameFor({ ...start, name: "" }) ? "" : start.name }));
  const [busy, setBusy] = useState(false);
  const patch = (p: Partial<Rule>) => setR((was) => ({ ...was, ...p }));
  const checked = useMemo(() => compile(r), [r]);
  // Said once there is something to say it about: not of an empty box.
  const wrong = !checked.ok && r.find.trim() ? `${r.kind === "pattern" ? "This pattern can’t be used. " : ""}${checked.why}` : undefined;
  const lines = sampleLines(app, sample), rules = useMemo(() => [r], [r]), { matched } = useMemo(() => look(rules, lines), [rules, lines]);
  const painter = useMemo(() => new Painter(app.theme), [app.theme]);
  // A profile that was deleted stays in the rule until the person takes it out: without it the rule would be for every terminal.
  const profiles = [...app.profiles, ...r.profiles.filter((id) => !app.profiles.some((p) => p.id === id)).map((id) => ({ id, name: "A deleted profile" }))];
  const [some, setSome] = useState(r.profiles.length > 0);
  const can = checked.ok && !busy && (!some || r.profiles.length > 0);
  const save = async () => {
    if (!can) return;
    setBusy(true);
    const next = { ...r, name: nameFor(r), profiles: some ? r.profiles : [], wholeWord: r.kind === "words" && r.wholeWord };
    // One that was deleted in another window meanwhile comes back: the person just saved it.
    const ok = await app.change((l) => (l.some((x) => x.id === next.id) ? l.map((x) => (x.id === next.id ? next : x)) : addRules(l, [next])));
    setBusy(false);
    if (ok) onDone(next.id);
  };
  return (
    <Dialog class="hl" title={fresh ? "New highlight" : `Edit ${start.name}`} width={680} typed={r} first="[data-hl-find] input" onClose={() => onDone()}
      footer={<><span class="hl-gap" /><Button disabled={busy} onClick={() => onDone()}>Cancel</Button><Button kind="primary" busy={busy} disabled={!can} onClick={() => void save()}>{fresh ? "Add highlight" : "Save"}</Button></>}>
      <div class="hl-body">
        <div class="hl-find" data-hl-find>
          <Field label="Look for" mono value={r.find} onInput={(v) => patch({ find: v.slice(0, FIND_MAX) })} onEnter={() => void save()} error={wrong} placeholder={r.kind === "words" ? "timeout, refused" : "\\d+ ms"}
            hint={r.kind === "words" ? "One word or phrase, or several with commas between them." : "A regular expression, as in JavaScript. One line is looked at at a time."} />
          <div class="hl-opts">
            <Segmented kind="choice" label="What you write is" value={r.kind} onChange={(kind) => patch({ kind })} items={[{ value: "words", label: "Words" }, { value: "pattern", label: "Pattern" }]} />
            <Checkbox label="Match case" checked={r.matchCase} onChange={(matchCase) => patch({ matchCase })} />
            {r.kind === "words" && <Checkbox label="Whole words only" checked={r.wholeWord} onChange={(wholeWord) => patch({ wholeWord })} />}
          </div>
        </div>
        <section class="hl-preview" aria-label="Preview">
          <div class="hl-bar"><SampleSwitch app={app} sample={sample} setSample={setSample} /><span class="hl-count" role="status">{checked.ok ? matchedWords(matched, lines.length) : ""}</span></div>
          <Preview rules={rules} lines={lines} theme={app.theme} label="How this highlight looks" />
        </section>
        <Fieldset legend="Colour">
          <div class="hl-colors">{COLORS.map((c) => (
            <label key={c} class="hl-color"><input type="radio" name="hl-color" checked={r.color === c} onChange={() => patch({ color: c })} /><i aria-hidden="true" style={{ background: painter.color(c) }} /><span>{COLOR_WORDS[c]}</span></label>
          ))}</div>
        </Fieldset>
        <div class="hl-field"><span class="hl-h">Look</span><Segmented kind="choice" label="Look" value={r.look} onChange={(v) => patch({ look: v })} items={[...LOOKS]} /></div>
        <Checkbox label="Tell me" sub="One alert when it matches in a terminal you are not looking at. The next comes after you have looked." checked={r.tell} onChange={(tell) => patch({ tell })} />
        <Disclosure title="More options" defaultOpen={!fresh && (some || !!r.name)}>
          <div class="hl-more">
            <Field label="Name" value={r.name} onInput={(name) => patch({ name: name.slice(0, NAME_MAX) })} placeholder={nameFor({ ...r, name: "" })} hint="Without one, it is named after what it looks for." />
            {profiles.length > 1 && (
              <Fieldset legend="Use it in">
                <div class="hl-profiles">
                  <Segmented kind="choice" label="Use it in" value={some ? "some" : "all"} onChange={(v) => setSome(v === "some")} items={[{ value: "all", label: "Every terminal" }, { value: "some", label: "Some profiles" }]} />
                  {some && profiles.map((p) => <Checkbox key={p.id} label={p.name} checked={r.profiles.includes(p.id)} onChange={(on) => patch({ profiles: on ? [...r.profiles, p.id] : r.profiles.filter((x) => x !== p.id) })} />)}
                  {some && !r.profiles.length && <small role="status">Pick at least one profile.</small>}
                </div>
              </Fieldset>
            )}
          </div>
        </Disclosure>
      </div>
    </Dialog>
  );
}
