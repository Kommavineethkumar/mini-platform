// A page's name, look and app, and the choice of a new page to start from.
import { useMemo, useState } from "preact/hooks";
import { Button, Dialog, Field, Icon, Select } from "@mini/kit";
import type { RemoteCtl } from "../ui/state";
import { controllableApps } from "../model";
import { Looks } from "./looks";
import { NAME_MAX, addPage, editPage, type ButtonPage } from "./model";
import { FromFile, StarterCard } from "./PagesSection";
import { starters } from "./starters";
import type { Pages } from "./usePages";

export function PageDialog({ ctl, pages, page, onClose }: { ctl: RemoteCtl; pages: Pages; page: ButtonPage; onClose: () => void }) {
  const [name, setName] = useState(page.name), [icon, setIcon] = useState(page.icon), [tone, setTone] = useState(page.tone), [appId, setAppId] = useState(page.appId ?? "");
  const apps = useMemo(() => [...controllableApps(ctl.snapshot)].sort((a, b) => a.name.localeCompare(b.name)), [ctl.snapshot.apps]);
  const gone = page.appId && !apps.some((a) => a.id === page.appId) ? [{ value: page.appId, label: `${page.appName} (not in Mini)` }] : [];
  const other = pages.doc.pages.find((p) => p.id !== page.id && p.appId && p.appId === appId);
  const save = async () => {
    const app = apps.find((a) => a.id === appId);
    const tied = appId ? { appId, appName: app?.name ?? page.appName ?? appId } : {};
    if (await pages.change(editPage(page.id, { name, icon, tone, ...tied }))) onClose();
  };
  return (
    <Dialog title="Page" width={460} onClose={onClose} typed={[name, icon, tone, appId]} class="pg-dialog"
      footer={<><Button kind="ghost" onClick={onClose}>Cancel</Button><Button kind="primary" onClick={() => void save()}>Save</Button></>}>
      <div class="pg-form">
        <Field label="Name" value={name} onInput={(v) => setName([...v].slice(0, NAME_MAX).join(""))} onEnter={() => void save()} />
        <Select label="Comes up by itself" value={appId} onChange={setAppId}
          options={[{ value: "", label: "Never" }, ...gone, ...apps.map((a) => ({ value: a.id, label: `When ${a.name} is in front` }))]}
          hint={other ? `“${other.name}” comes up with it now, and will not any more.` : undefined} />
        <Looks icon={icon} tone={tone} onIcon={setIcon} onTone={setTone} />
      </div>
    </Dialog>
  );
}

export function NewPageDialog({ ctl, pages, onBlank, onFile, onClose }: { ctl: RemoteCtl; pages: Pages; onBlank: () => void; onFile: () => void; onClose: () => void }) {
  const [list] = useState(() => starters(ctl.snapshot, ctl.target.app, pages.doc, 5));
  return (
    <Dialog title="New page" width={560} onClose={onClose} class="pg-dialog" footer={<Button kind="ghost" onClick={onClose}>Cancel</Button>}>
      <div class="pg-starters">
        {list.map((s) => <StarterCard key={s.id} s={s} onPick={() => void pages.change(addPage(s.page)).then((ok) => { if (ok) { pages.pick(s.page.id); onClose(); } })} />)}
        <button type="button" class="pg-starter pg-blank" onClick={onBlank}>
          <span class="pg-starter-tiles" aria-hidden="true"><span class="pg-mini"><Icon name="plus" size={14} /></span></span>
          <strong>Empty page</strong><span class="muted">Choose every button yourself.</span>
        </button>
      </div>
      <FromFile onPick={onFile} />
    </Dialog>
  );
}
