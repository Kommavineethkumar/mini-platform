// "Save to a file": which pages, and what of the person's own words goes with them, since they may give the file to someone.
import { useMemo, useState } from "preact/hooks";
import { Button, Dialog, Icon, Segmented } from "@mini/kit";
import { plural } from "../../model";
import type { RemoteCtl } from "../../ui/state";
import type { ButtonPage } from "../model";
import { saveFile } from "./file";
import { download } from "./pick";
import { Value } from "./Value";

export function SaveDialog({ ctl, page, all, onClose }: { ctl: RemoteCtl; page: ButtonPage; all: readonly ButtonPage[]; onClose: () => void }) {
  const [what, setWhat] = useState<"one" | "all">("one");
  const apps = ctl.snapshot.apps;
  const out = useMemo(() => saveFile(what === "all" ? all : [page], apps), [what, all, page, apps]);
  const save = () => {
    if (!download(out.name, out.text)) { ctl.say("This window could not save the file. Nothing was changed.", "err"); return; }
    ctl.say(`Saving ${out.pages === 1 ? "the page" : plural(out.pages, "page")} as ${out.name}`);
    onClose();
  };
  return (
    <Dialog title="Save to a file" width={520} onClose={onClose} class="pg-dialog ps-dialog" first=".ps-dialog .df .btn:last-child"
      sub="Keep the file as a copy, or give it to someone who uses Mini."
      footer={<><Button kind="ghost" onClick={onClose}>Cancel</Button><Button kind="primary" icon="download" disabled={out.tooLarge} onClick={save}>Save file</Button></>}>
      <div class="pg-form">
        {all.length > 1 && <Segmented kind="choice" label="What to save" value={what} onChange={setWhat} items={[{ value: "one", label: "This page" }, { value: "all", label: `All ${all.length} pages` }]} />}
        <p class="ps-file"><Icon name="doc" size={16} /><span><strong>{out.name}</strong><span class="muted">{what === "all" ? `${plural(out.pages, "page")}, ` : ""}{plural(out.buttons, "button")}</span></span></p>
        {out.tooLarge && <p class="ps-line" data-kind="warn" role="alert"><Icon name="warn" size={14} /><span>This is too much for one file. Save one page at a time.</span></p>}
        {out.left.length > 0 && (
          <div class="ps-line" data-kind="ok">
            <Icon name="lock" size={14} />
            <div>
              <p>Left out, because it looks like a password, a key or a card number. In the file these buttons ask for it each time. Yours stay as they are.</p>
              <ul class="ps-words">{out.left.map((l, i) => <li key={i}><strong>{l.button}</strong><span>{[...new Set(l.titles)].join(", ")}</span></li>)}</ul>
            </div>
          </div>
        )}
        {out.words.length > 0 ? (
          <section class="pg-field" aria-labelledby="ps-words-h">
            <h3 class="ps-h" id="ps-words-h">Your filled-in words go into the file</h3>
            <p class="pg-lead">Anyone who has the file can read them.</p>
            <ul class="ps-words ps-box">{out.words.map((w, i) => <li key={i}><strong>{w.button}</strong><span class="muted">{w.title}</span><Value text={w.value} of={`${w.title} in ${w.button}`} /></li>)}</ul>
          </section>
        ) : <p class="pg-lead">{out.left.length ? "Nothing else you filled in goes into the file." : "Nothing is filled in on these buttons, so the file holds only their names, looks and steps."}</p>}
      </div>
    </Dialog>
  );
}
