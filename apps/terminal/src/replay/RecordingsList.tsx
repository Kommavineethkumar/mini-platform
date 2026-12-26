// The recordings there are: play one, keep it, name it, save it or delete it, and open one from a file.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Chip, Dialog, EmptyPanel, FilePicker, Icon, IconButton, MenuItem, MenuSep, Popover, agoInline } from "@mini/kit";
import { KEPT_MAX, KEPT_SIZE } from "./kept";
import type { Item, RecordingsApp } from "./useRecordings";
import { clock, coveredWords, sizeWords, spoken } from "./words";

export function RecordingsList({ app, from }: { app: RecordingsApp; from?: string }) {
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const [naming, setNaming] = useState<{ id: string; value: string } | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [bad, setBad] = useState<{ file: string; why: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const goTo = (id: string | null) => requestAnimationFrame(() => {
    const rows = [...(body.current?.querySelectorAll<HTMLElement>("[data-rec]") ?? [])];
    (rows.find((r) => r.dataset.rec === id) ?? rows[0] ?? body.current?.closest<HTMLElement>("[role=dialog]"))?.focus();
  });
  useLayoutEffect(() => { if (from) goTo(from); }, [from]);
  useEffect(() => { if (app.gone) body.current?.querySelector<HTMLElement>(".recs-undo")?.focus(); }, [app.gone]);

  const open = async (files: File[]) => {
    const f = files[0];
    if (!f || busy) return;
    setBad(null); setBusy(true);
    const why = await app.open(f);
    setBusy(false);
    if (why) setBad({ file: f.name, why });
  };
  const rename = async () => {
    if (!naming) return;
    const { id } = naming, name = naming.value.trim();
    if (name && name !== app.items.find((i) => i.id === id)?.name && !(await app.rename(id, name))) return;
    setNaming(null); goTo(id);
  };
  const pick = app.items.find((i) => i.id === menu?.id), toSave = app.items.find((i) => i.id === saving);
  const picker = <FilePicker label="Open a recording" accept=".cast" buttonLabel={busy ? "Opening…" : "Choose file"} emptyText="A .cast file, or drop it here" disabled={busy} onFiles={(f) => void open(f)} />;
  const line = (i: Item) => [sizeWords(i.size), agoInline(i.at), i.foreign ? "from a file" : ""].filter(Boolean).join(" · ");

  return (
    <>
    <Dialog class="recs" title="Recordings" sub="Play back what a terminal showed, or save it as a file to share." width={640} onClose={app.close} first={from ? `[data-rec="${from}"]` : "[data-rec], .mini-empty-panel .btn"}>
      <div class="recs-body" ref={body}>
        {app.gone && (
          <div class="recs-said" role="status"><span>Deleted “{app.gone.name}”</span>
            <Button size="sm" icon="undo" label={`Undo deleting ${app.gone.name}`} class="recs-undo" onClick={() => void app.undo().then(goTo)}>Undo</Button></div>
        )}
        {app.state === "unavailable" && <div class="recs-said" role="alert"><span>The recordings kept in Terminal could not be read. Nothing was changed.</span><Button size="sm" onClick={app.reload}>Try again</Button></div>}
        {app.items.length === 0
          ? app.state === "loading"
            ? <EmptyPanel kind="loading" title="Looking for your recordings" />
            : <EmptyPanel icon="present" title="No recordings yet" body="Record a session to play back later what it showed. What you type is never recorded." action={app.canRecord ? { label: "Record this session", onClick: app.start } : undefined} />
          : (
            <ul class="recs-list" aria-label="Recordings">
              {app.items.map((i) => (
                <li key={i.id}>
                  {naming?.id === i.id
                    ? (
                      <form class="recs-name" onSubmit={(e) => { e.preventDefault(); void rename(); }} onKeyDown={(e) => { if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); setNaming(null); goTo(i.id); } }}>
                        <input class="inp" aria-label="Name of the recording" maxLength={80} spellcheck={false} value={naming.value} ref={(el) => { if (el && el.dataset.met !== "1") { el.dataset.met = "1"; el.focus(); el.select(); } }} onInput={(e) => setNaming({ id: i.id, value: e.currentTarget.value })} />
                        <Button size="sm" onClick={() => { setNaming(null); goTo(i.id); }}>Cancel</Button>
                        <Button size="sm" kind="primary" type="submit" disabled={!naming.value.trim()}>Rename</Button>
                      </form>
                    )
                    : (
                      <>
                        <button type="button" class="recs-row" data-rec={i.id} aria-label={`Play ${i.name}, ${spoken(i.length)}, ${line(i)}, ${i.kept ? "kept in Terminal" : "until Terminal closes"}`} onClick={() => app.show({ kind: "play", id: i.id })}>
                          <span class="recs-play" aria-hidden="true"><Icon name="play" size={14} /></span>
                          <b>{i.name}</b>
                          <span class="recs-time">{clock(i.length)}</span>
                          <small>{line(i)}</small>
                        </button>
                        {i.kept ? <Chip tone="ok" icon="check">Kept</Chip> : <Chip>Until Terminal closes</Chip>}
                        <IconButton icon="more" label={`More for ${i.name}`} haspopup="menu" expanded={menu?.id === i.id} onClick={(e: MouseEvent) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: r.right - 220, y: r.bottom + 4, id: i.id }); }} />
                      </>
                    )}
                </li>
              ))}
            </ul>
          )}
        <div class="recs-open">
          {picker}
          {bad && <p class="recs-bad" role="alert"><b>{bad.file}</b> {bad.why}</p>}
        </div>
        {app.items.length > 0 && <p class="recs-note">A recording goes when Terminal closes, unless you keep it here (up to {KEPT_MAX}, each up to {KEPT_SIZE / 1000} KB, until you delete it) or save it as a file.</p>}
      </div>
      {menu && pick && (
        <Popover x={menu.x} y={menu.y} width={220} onClose={() => setMenu(null)} label={`More for ${pick.name}`}>
          <MenuItem icon="download" onClick={() => { setMenu(null); setSaving(pick.id); }}>Save as file…</MenuItem>
          {!pick.kept && <MenuItem icon="box" disabled={pick.size > KEPT_SIZE} sub={pick.size > KEPT_SIZE ? `Too large to keep: over ${KEPT_SIZE / 1000} KB` : undefined} onClick={() => { setMenu(null); void app.keep(pick.id).then(() => goTo(pick.id)); }}>Keep in Terminal</MenuItem>}
          <MenuItem icon="edit" onClick={() => { setMenu(null); setNaming({ id: pick.id, value: pick.name }); }}>Rename</MenuItem>
          <MenuSep />
          <MenuItem icon="trash" danger onClick={() => { setMenu(null); void app.remove(pick.id); }}>Delete</MenuItem>
        </Popover>
      )}
    </Dialog>
    {toSave && (
      <Dialog title="Save this recording as a file?" width={440} onClose={() => { setSaving(null); goTo(toSave.id); }}
        footer={<><Button onClick={() => app.show({ kind: "play", id: toSave.id })}>Look through it first</Button><span class="recs-gap" /><Button kind="primary" onClick={() => { setSaving(null); void app.save(toSave.id); goTo(toSave.id); }}>Save file</Button></>}>
        <p class="recs-ask">{toSave.covered === null ? "This recording came from a file. Look through it before you share it." : coveredWords(toSave.covered)}</p>
      </Dialog>
    )}
    </>
  );
}
