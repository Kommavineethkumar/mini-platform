// Where you left off in the code (Labs, `labsCodeLeftOff`): the card, in at most five lines. On the welcome screen it is part of
// the page; with a file open it sits in the corner over the text, and goes when the person types, carries on or closes it.
import { Button, IconButton } from "@mini/kit";
import { useId } from "preact/hooks";
import { basename } from "../paths";
import { fileRows, whenWords } from "./model";
import type { LeftOffNow } from "./useLeftOff";
import "./leftoff.css";

/** `allChanges`: opens the list of changed files, where that lab is on. */
export function LeftOffCard({ left, corner, allChanges }: { left: LeftOffNow; corner?: boolean; allChanges?: () => void }) {
  const id = useId(), { about } = left;
  if (!about) return null;
  const { edit } = about;
  return (
    <section class={`leftoff${corner ? " corner" : ""}`} aria-labelledby={id}
      onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); left.close(); } }}>
      <div class="leftoff-head"><h3 id={id}>Where you left off</h3><IconButton icon="x" size={14} label="Close" onClick={left.close} /></div>
      <dl>
        {edit && <><dt>Last edit</dt><dd title={edit.path}><b>{basename(edit.path)}</b>, line {edit.line}{edit.part && <>, {edit.part.word} {edit.part.word === "under" ? <>“{edit.part.name}”</> : <code>{edit.part.name}</code>}</>} <span class="leftoff-when">{whenWords(edit.at, Date.now())}</span></dd></>}
        {fileRows(about).map((r) => (
          <Line key={r.key} label={r.label}>
            {r.lead && <>{r.lead}: </>}
            {r.files.map((f, i) => <span key={f.path}>{i > 0 && ", "}{f.opens ? <button type="button" class="leftoff-file" title={`Open ${f.path}`} onClick={() => left.open(f.path)}>{f.name}</button> : <span title={f.path}>{f.name}</span>}</span>)}
            {r.more > 0 && <> and {r.key === "git" && allChanges ? <button type="button" class="leftoff-file" onClick={allChanges}>{r.more} more</button> : `${r.more} more`}</>}
          </Line>
        ))}
      </dl>
      <div class="leftoff-acts">
        {edit && <Button size="sm" kind="primary" onClick={left.carryOn}>Carry on</Button>}
        <Button size="sm" icon="agent" disabled={left.asking} title="Puts the question and your changes in the Agent's box, for you to read and send" onClick={() => void left.ask()}>Ask the Agent to catch me up</Button>
      </div>
    </section>
  );
}

const Line = ({ label, children }: { label: string; children: preact.ComponentChildren }) => <><dt>{label}</dt><dd>{children}</dd></>;
