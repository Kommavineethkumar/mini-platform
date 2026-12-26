// One shared file: what it is, what changed in it, and what this person can do with it.
import { Banner, Button, Dialog, EmptyPanel, Icon, IconButton, ProgressLine, Spinner, useMakesRoom, Waiting } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { formatBytes, relativeTime } from "../core";
import { focusFell, useFocusBack } from "../focus";
import { MoreMenu, type MoreRow } from "../MoreMenu";
import { Comments } from "./Comments";
import { Earlier, WhatChanged } from "./Earlier";
import { useSwapped } from "../motion";
import { useGather } from "./gather";
import { MoveDialog } from "./GroupPick";
import { cleanGroup, groupOf, named, type Place } from "./groups";
import type { Opened, OwnState, Saved, ShelfHost } from "./host";
import { discussLabel, discussWords } from "./look";
import { MarkWord } from "./Needed";
import { OpenedBy } from "./OpenedBy";
import { useLooking } from "./said";
import { SharedView } from "./SharedView";
import type { Mark, SharedFile } from "./shelf";
import type { Groups } from "./useGroups";
import { type NewVersion, type Review, UpdateDialog } from "./UpdateDialog";
import { leafOf, type Replaced, type Yours } from "./yours";

/** This one is about the copy the person saved, so it stays after they looked. The others go. */
export const SAVED_MARK: Mark = "Updated since you saved a copy";

/** Look now, and again when the person comes back: they may have changed the file in another app meanwhile. */
function useOnReturn(look: () => void, on: boolean, keys: unknown[]) {
  useEffect(() => {
    if (!on) return;
    const again = () => { if (document.visibilityState !== "hidden") look(); };
    again();
    window.addEventListener("focus", again);
    document.addEventListener("visibilitychange", again);
    return () => { window.removeEventListener("focus", again); document.removeEventListener("visibilitychange", again); };
  }, [on, ...keys]);
}

type Busy = "save" | "undo" | "update" | "stop" | "replace";
/** What can be taken back: a copy that was saved, or one that was replaced. */
type Done = { words: string } & ({ saved: Saved } | { replaced: Replaced });

export function Detail({ host, file, groups, told, now, back, onTyped }: { host: ShelfHost; file: SharedFile; groups: Groups; /** The person was told that teammates see what they open. */ told: boolean; now: number; back?: () => void; /** A comment that is typed and not sent. */ onTyped: (text: string) => void }) {
  const [opened, setOpened] = useState<Opened>({ kind: "reading" });
  const [turn, setTurn] = useState(0);
  const [own, setOwn] = useState<OwnState>();
  const [yours, setYours] = useState<Yours>();
  const [view, setView] = useState<"file" | "changes" | "before">("file");
  /** Why the saved copy was not replaced, for this version. */
  const [kept, setKept] = useState<{ why: "changed" | "draft"; version: number }>();
  const [busy, setBusy] = useState<Busy>();
  const [part, setPart] = useState(0);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [done, setDone] = useState<Done>();
  const [asking, setAsking] = useState<"stop" | "update" | "back" | "group">();
  /** The version a copy was saved of. */
  const [took, setTook] = useState<number>();
  /** What the person wrote about a change that has not gone out yet. */
  const [line, setLine] = useState("");
  useFocusBack(!!busy);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const mine = file.by.id === host.me?.id, online = host.state === "live";
  const { note: changed, before } = host.told(file);
  const { talk, info, discuss } = useGather(file, host.scopeKey);
  // After `useGather` named it, so that Mini knows which file it is about.
  useEffect(() => host.did(file), [file.id]);
  /** The copy `opened` is about: just after an update it is still the one before. */
  const tried = useRef<string>();
  // Looked at once its words are on screen, or once it is clear that they can't be. Offline it is still to be seen.
  const looking = useLooking(), met = tried.current === file.copy && (opened.kind === "ready" || (opened.kind === "failed" && online)), isNew = host.news.some((f) => f.id === file.id);
  useEffect(() => { if (looking && met && isNew) host.look([file]); }, [looking, met, isNew, file.version]);

  useEffect(() => {
    const stop = new AbortController();
    setOpened({ kind: "reading" });
    const end = (now: Opened) => { if (stop.signal.aborted) return; tried.current = file.copy; setOpened(now); };
    host.open(file, stop.signal).then((bytes) => end({ kind: "ready", bytes }), (e) => end({ kind: "failed", message: host.words(e) }));
    return () => stop.abort();
  }, [file.copy, turn]);
  // Back online, a copy that could not be fetched is tried again by itself.
  useEffect(() => { if (online && opened.kind === "failed") setTurn((n) => n + 1); }, [online]);
  // Each look names the version it is about, so a slow one is not taken for the next.
  const about = useRef(file.version);
  about.current = file.version;
  const lookOwn = () => { const { version } = file; void host.own(file).then((state) => { if (alive.current && about.current === version) setOwn(state); }).catch(() => {}); };
  const lookYours = () => { const { version } = file; return host.yours(file).then((state) => { if (alive.current && about.current === version) setYours(state); }).catch(() => {}); };
  useOnReturn(lookOwn, mine, [file.version]);
  useOnReturn(() => void lookYours(), !mine, [file.version]);

  const old = yours?.kind === "old" ? yours : undefined, compares = !!old || !!before;
  const shown = view === "changes" && !compares ? "file" : view === "before" && !before ? "file" : view;
  // What had the keyboard went with the view it stood in.
  const inside = useRef<HTMLDivElement>(null), was = useRef(shown);
  useLayoutEffect(() => { if (was.current !== shown && focusFell()) inside.current?.focus({ preventScroll: true }); was.current = shown; });

  const run = async (what: Busy, work: () => Promise<void>) => {
    if (busy) return;
    setBusy(what);
    setError("");
    setNote("");
    try { await work(); }
    // Shared files may be closed by now, or show another file. That it is still shared, say, has to reach the person all the same.
    catch (e) { if (alive.current) setError(host.words(e)); else mini.ui.toastError(`${file.name}: ${host.words(e)}`); }
    finally { if (alive.current) setBusy(undefined); }
  };
  const put = (next: Done) => { if (alive.current) { setKept(undefined); setDone(next); } };
  const save = () => run("save", async () => {
    if (opened.kind !== "ready") return;
    const saved = await host.save(file, opened.bytes);
    if (alive.current) setTook(file.version);
    put({ saved, words: `Saved as ${saved.name} in ${host.into}.` });
    await lookYours();
  });
  const saveBefore = (bytes: Uint8Array<ArrayBuffer>, version: number) => run("save", async () => {
    const saved = await host.saveBefore(file, bytes);
    put({ saved, words: `Saved version ${version} as ${saved.name} in ${host.into}.` });
  });
  const undo = () => run("undo", async () => {
    if (!done) return;
    if ("saved" in done) await host.unsave(file, done.saved); else await host.putBack(file, done.replaced);
    if (alive.current) { setDone(undefined); setNote("saved" in done ? "The saved copy is in Trash." : "Your copy is as it was before."); }
    await lookYours();
  });
  const replace = () => run("replace", async () => {
    if (opened.kind !== "ready") return;
    const { version } = file, out = await host.replace(file, opened.bytes);
    if (!alive.current) return;
    if (out.kind === "replaced") setTook(version);
    if (out.kind === "replaced") put({ replaced: out.replaced, words: `Your copy ${leafOf(out.replaced.path)} is now version ${version}.` });
    else if (out.kind === "same") { setKept(undefined); setNote("Your copy already holds the new version."); }
    else if (out.kind !== "gone") setKept({ why: out.kind, version });
    await lookYours();
  });
  const beside = () => run("save", async () => {
    if (opened.kind !== "ready") return;
    const saved = await host.beside(file, opened.bytes);
    if (alive.current) setTook(file.version);
    put({ saved, words: `The new version is saved beside your copy as ${saved.name}.` });
    await lookYours();
  });
  const send = (next: NewVersion, words: string, version: number | undefined) => {
    setAsking(undefined);
    setLine(words);
    void run("update", async () => {
      setPart(0);
      const said = await host.update(file, next, words, version, (sent, of) => { if (alive.current) setPart(sent / of); });
      if (!alive.current) return;
      host.did(file);
      setLine("");
      setView("file");
      if (version === undefined) setOwn((state) => state && state.kind !== "gone" ? { ...state, kind: "same" } : state);
      setNote(said);
    });
  };
  /** The copy teammates see now. One that can't be opened is no reason to keep it from being replaced. */
  const shared = async (signal: AbortSignal): Promise<Review["now"]> => {
    try { return { name: "the shared copy", bytes: opened.kind === "ready" && tried.current === file.copy ? opened.bytes : await host.open(file, signal), at: file.updatedAt }; }
    catch (e) { if (online) return undefined; throw e; }
  };
  const loadMine = async (signal: AbortSignal): Promise<Review> => {
    const [own, now] = await Promise.all([host.readMine(file), shared(signal)]);
    return { now, next: { name: "your file", bytes: own.bytes, path: own.path, mtime: own.mtime, at: own.mtime ?? undefined } };
  };
  const loadBefore = async (signal: AbortSignal): Promise<Review> => {
    if (!before) throw new Error("no version before");
    const [bytes, now] = await Promise.all([host.openBefore(file, before, signal), shared(signal)]);
    return { now, next: { name: `version ${before.version}`, bytes, path: "", mtime: null, at: before.at } };
  };

  // What a press answers with, "Saved as…", why nothing was replaced or how far it is, comes in over the file, which makes room for it.
  const answers = useRef<HTMLElement | null>(null);
  useMakesRoom(answers, [done?.words, note, error, busy === "update" && "updating", old && kept?.version === file.version && kept.why].filter(Boolean).join("\n"), ":scope > [data-said]");
  // The file, what changed in it, or the version before: one takes the place of the other.
  useSwapped(inside, shown);

  const mark = host.mark(file) === SAVED_MARK ? SAVED_MARK : undefined, updated = file.version > 1;
  const canUpdate = !host.readOnly && mine && own?.kind === "changed", canReplace = !!old && host.canSave && kept?.version !== file.version;
  const ready = opened.kind === "ready", group = groupOf(groups.groups, file.id);
  const move = async (place: Place) => {
    await groups.put(file.id, place);
    host.did(file, "none" in place ? "took the file out of its group" : "moved the file to a group");
    const into = "name" in place ? named(groups.groups, place.name)?.name ?? cleanGroup(place.name) : "group" in place ? groups.groups.find((g) => g.id === place.group)?.name : undefined;
    if (alive.current) setNote(into === undefined ? "The file is in no group now." : `Moved to “${into}”.`);
  };
  const more: MoreRow[] = [
    ...(host.readOnly || groups.state !== "ready" ? [] : [{ key: "group", label: "Move to a group…", icon: "folder", ...(group ? { sub: `In “${group.name}”` } : {}), disabled: !groups.online, onSelect: () => setAsking("group") }]),
    ...(!host.readOnly && host.mayStop(file) ? [{ key: "stop", label: "Stop sharing…", icon: "lock", disabled: !online || !!busy, onSelect: () => setAsking("stop") }] : []),
  ];
  return <>
    <header ref={(el) => { answers.current = el?.parentElement ?? null; }} class="shelf-head">
      {back && <IconButton icon="left" label="Back to the list" onClick={back} />}
      <div class="shelf-title"><h3>{file.name}</h3>
        <p>{mine ? "You shared this" : `Shared by ${file.by.name}`} {relativeTime(file.at, now)}{updated ? ` · updated ${relativeTime(file.updatedAt, now)}` : ""} · {formatBytes(file.size)}{mark && <> <MarkWord mark={mark} /></>}</p></div>
    </header>
    {file.why && <p class="shelf-whyline">{file.why}</p>}
    {(changed || before) && <p class="shelf-version"><span><strong>Version {file.version}</strong>{changed ? `: ${changed}` : ""}</span>
      {before && shown !== "before" && <button type="button" class="shelf-link" onClick={() => setView("before")}>Look at version {before.version}</button>}</p>}
    <OpenedBy host={host} file={file} front={looking && ready && tried.current === file.copy && shown === "file"} saved={took} told={told} now={now} />
    <div class="shelf-actions">
      {canUpdate && <Button size="sm" kind="primary" icon="upload" haspopup="dialog" disabled={!online || !!busy} onClick={() => setAsking("update")}>{busy === "update" ? "Updating…" : "Update shared copy…"}</Button>}
      {canReplace && <Button size="sm" kind="primary" icon="refresh" disabled={!ready || !!busy} title={`Puts this version in ${old.path}`} onClick={() => void replace()}>{busy === "replace" ? "Updating…" : "Update my copy"}</Button>}
      {compares && <Button size="sm" onClick={() => setView(shown === "changes" ? "file" : "changes")}>{shown === "changes" ? "Show the file" : "See what changed"}</Button>}
      <Button size="sm" kind={canUpdate || old ? undefined : "primary"} icon="download" disabled={!host.canSave || !ready || !!busy} title={host.canSave ? `Saves into ${host.into}` : undefined} onClick={() => void save()}>{busy === "save" ? "Saving…" : "Save a copy"}</Button>
      {talk === "yes" && <Button size="sm" icon="chat" label={discussLabel(file.name, info)} onClick={discuss}>{discussWords(info)}</Button>}
      {busy === "stop" ? <span class="shelf-quiet" role="status">Stopping…</span> : more.length > 0 && <MoreMenu label={`More for ${file.name}`} menuLabel="Shared file" groups={[more]} width={240} />}
    </div>
    {host.from?.file === file.id && <p class="shelf-note"><Icon name="info" size={13} /><span>You sent this from {host.from.app}.{host.from.open && <> <button type="button" class="shelf-link" onClick={host.from.open}>Open in {host.from.app}</button></>}</span></p>}
    {!host.canSave && <p class="shelf-note"><Icon name="info" size={13} /><span>To save a copy, choose a folder for this workspace on the Files page.</span></p>}
    {busy === "update" && <ProgressLine value={part} label={`Updating ${file.name}`} />}
    {canUpdate && <p class="shelf-note"><Icon name="info" size={13} /><span>Your file is different from this copy. Updating replaces the copy that teammates see.{host.draft(own.path) ? " Your unsaved edits are not included." : ""}</span></p>}
    {!host.readOnly && mine && own?.kind === "gone" && <p class="shelf-note"><Icon name="info" size={13} /><span>Your own file is no longer where it was, so this copy can't be updated. Teammates can still open it.</span></p>}
    {yours?.kind === "gone" && <p class="shelf-note"><Icon name="info" size={13} /><span>Your copy is no longer at {yours.path}. To have the new version, save a copy.</span></p>}
    {old && kept?.version === file.version && <div class="shelf-kept" data-said role="status">
      <p class="shelf-note"><Icon name="info" size={13} /><span>{kept.why === "draft" ? `${leafOf(old.path)} is open in Files with edits that are not saved, so nothing was replaced.` : `You changed ${leafOf(old.path)} since you saved it, so nothing was replaced.`}</span></p>
      <div class="shelf-actions"><Button size="sm" disabled={!ready || !!busy} onClick={() => void beside()}>Keep both</Button>{kept.why === "draft" && <Button size="sm" kind="ghost" onClick={() => setKept(undefined)}>Try again</Button>}</div>
    </div>}
    <div class="sr-only" role="status">{done ? `${done.words} You can undo it.` : note}</div>
    {done && <p class="shelf-note" data-said><Icon name="check" size={13} /><span>{done.words} <button type="button" class="shelf-link" disabled={!!busy} onClick={() => void undo()}>Undo</button></span></p>}
    {note && <p class="shelf-note" data-said><Icon name="check" size={13} />{note}</p>}
    {error && <Banner tone="danger" role="alert" onDismiss={() => setError("")}>{error}</Banner>}
    <div ref={inside} tabIndex={-1} class={shown === "changes" ? "shelf-compare" : "shelf-view"}>
      {shown === "before" && before ? <Earlier key={before.copy} host={host} file={file} before={before} busy={!!busy} onSave={(bytes) => void saveBefore(bytes, before.version)}
        onBack={mine && !host.readOnly ? () => setAsking("back") : undefined} onClose={() => setView("file")} />
        : shown === "changes" && ready ? <WhatChanged key={file.copy} host={host} file={file} bytes={opened.bytes} yours={old} before={before} />
          : <div class="shelf-inside">{ready ? <SharedView key={file.copy} file={file} bytes={opened.bytes} />
            : opened.kind === "reading" ? <Waiting class="shelf-wait" role="status"><Spinner /><p>Opening the copy…</p></Waiting>
              : <EmptyPanel size="compact" kind="error" title="This copy can't be opened" body={opened.message} action={{ label: "Try again", icon: "refresh", onClick: () => setTurn((n) => n + 1) }} />}</div>}
    </div>
    <Comments key={file.id} file={file} scopeKey={host.scopeKey} me={host.me} mayWrite={{ role: !host.readOnly, online }} talk={talk} now={now} onTyped={onTyped} />
    {asking === "stop" && <Dialog title="Stop sharing this file?" sub={file.name} onClose={() => setAsking(undefined)}
      footer={<><Button onClick={() => setAsking(undefined)}>Cancel</Button><Button kind="danger" disabled={!online} onClick={() => { setAsking(undefined); void run("stop", async () => { await host.stop(file); groups.forget(file.id); }); }}>Stop sharing</Button></>}>
      <p class="shelf-says" data-tells>{mine ? "Teammates can no longer open this copy, and its comments go with it. Copies they already saved stay with them. Your own file stays where it is."
        : `${file.by.name} shared this. No one can open this copy after that, and its comments go with it. Copies people already saved stay with them, and ${file.by.name} keeps the original file.`}{info.comments > 0 && " What was said in its discussion stays."}</p>
    </Dialog>}
    {asking === "group" && !host.readOnly && <MoveDialog file={file.name} team={host.team} groups={groups.groups} now={group} online={groups.online && online} move={move} onClose={() => setAsking(undefined)} />}
    {asking === "update" && canUpdate && <UpdateDialog title="Update the shared copy?" action="Update shared copy" file={file.name} team={host.team} note={line} draft={host.draft(own.path)} online={online}
      says={`Version ${file.version} stays there to look at${before ? `; version ${before.version} goes` : ""}.`}
      load={loadMine} words={host.words} onSend={(next, words) => send(next, words, undefined)} onClose={(words) => { setLine(words); setAsking(undefined); }} />}
    {asking === "back" && before && <UpdateDialog title={`Bring back version ${before.version}?`} action="Bring it back" file={file.name} team={host.team} note={`Brought back version ${before.version}`} draft={false} online={online}
      says={`It becomes version ${file.version + 1}, and version ${file.version} stays there to look at. Your own file is not changed.`}
      load={loadBefore} words={host.words} onSend={(next, words) => send(next, words, before.version)} onClose={() => setAsking(undefined)} />}
  </>;
}
