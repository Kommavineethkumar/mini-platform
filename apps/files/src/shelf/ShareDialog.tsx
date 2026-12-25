// "Share with <workspace>…": exactly what teammates will see, and one button that does it. Until that button nothing leaves this device.
// The same dialog for a file of the person's own and for words another app sent here (sent.ts), which are no file yet.
import { Banner, Button, Dialog, Field, Icon, ProgressLine } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { fileIcon, formatBytes } from "../core";
import { useFocusBack } from "../focus";
import { ShelfProblem } from "./copy";
import { type Facts, lookAt, readOwn } from "./disk";
import { type Bytes, shelfWords } from "./jobs";
import { GroupPick, NO_GROUP, placeOf, unnamed } from "./GroupPick";
import { type Placing, placingOf } from "./placing";
import { bytesOf, fileOf, lookAtWords, nameFor, type SentWords } from "./sent";
import { cleanWhy, plural, shareProblem, type SharedFile, WHY_MAX } from "./shelf";
import { useGroups } from "./useGroups";

/** Words in place of a file. */
export interface ShareWords {
  sent: SentWords;
  /** Why they can't be shared from here at all, in words, and the button that helps. */
  closed?: { says: string; label?: string; open?: () => void };
  /** Keep them as a file of the person's own. Not there without a folder. */
  save?: (file: Bytes) => Promise<void>;
}
export interface ShareDialogProps {
  /** Empty for words. */
  path: string;
  words?: ShareWords;
  workspace: string | undefined;
  /** The workspace's or project's name. */
  team: string;
  /** The team, for its groups. Left out where nothing can be shared. */
  scopeKey?: string;
  files?: SharedFile[];
  /** Why the button waits, in words: opening, offline. */
  wait?: string;
  /** The file is open here with edits that are not saved. */
  draft: boolean;
  /** This person already shares this very file. */
  onShelf?: () => void;
  /** The request this file is picked for. `gone`: it was closed while the dialog was open. */
  request?: { name: string; what: string; why: string; gone: boolean };
  share: (file: Bytes, why: string, onPart: (done: number, of: number) => void, signal: AbortSignal, placing?: Placing) => Promise<unknown>;
  onClose: () => void;
}

/** The first lines of what was sent, as plain text. */
function FirstLook({ text }: { text: string }) {
  const [all, setAll] = useState(false);
  const look = useMemo(() => lookAtWords(text, all), [text, all]);
  const box = useRef<HTMLElement>(null);
  // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it.
  return <div class="shelf-look"><section ref={box} class="shelf-lines" aria-label="What it says" tabIndex={0}>{look.text}{(look.more || look.cut) && "…"}</section>
    {look.more ? <button type="button" class="shelf-link" onClick={() => { setAll(true); box.current?.focus({ preventScroll: true }); }}>{look.lines > 1 ? `Show all ${plural(look.lines, "line")}` : "Show all of it"}</button>
      : look.cut && <p class="shelf-quiet">Too long to show here in full. The whole text goes into the file.</p>}</div>;
}

const NO_FILES: SharedFile[] = [];
export function ShareDialog({ path, words, workspace, team, scopeKey, files = NO_FILES, wait, draft, onShelf, request, share, onClose }: ShareDialogProps) {
  const [typed, setTyped] = useState(words?.sent.name ?? "");
  const name = words ? nameFor(typed) : path.slice(path.lastIndexOf("/") + 1);
  const text = words?.sent.text, bytes = useMemo(() => text === undefined ? undefined : bytesOf(text), [text]);
  const [found, setFacts] = useState<Facts | string>();
  const facts = bytes ? words?.closed?.says ?? shareProblem("words.md", { size: bytes.length }) ?? { size: bytes.length, mtime: null } : found;
  /** What is wrong with the name the person typed. */
  const misnamed = words && (name ? shareProblem(name) : "Give the file a name.");
  const [why, setWhy] = useState(request?.why ?? "");
  const groups = useGroups(scopeKey, files), [group, setGroup] = useState(NO_GROUP);
  const [error, setError] = useState("");
  const [part, setPart] = useState<number>();
  const job = useRef<AbortController>();
  useEffect(() => {
    let live = true;
    if (!words) void lookAt(path, workspace).then((found) => { if (live) setFacts(found); });
    return () => { live = false; job.current?.abort(); };
  }, [path, workspace]);

  const ready = typeof facts === "object";
  const sending = part !== undefined;
  const [saving, setSaving] = useState(false);
  useFocusBack(sending || saving);
  const go = async () => {
    if (!ready || sending || wait || misnamed || unnamed(group)) return;
    const mine = new AbortController();
    job.current = mine;
    setError("");
    setPart(0);
    try {
      const file = bytes ? fileOf(name, bytes) : await readOwn(path, workspace);
      if (mine.signal.aborted) return;
      if (file.bytes.length !== facts.size) {
        // What was on screen is what the person agreed to.
        setFacts({ size: file.bytes.length, mtime: file.mtime });
        throw new ShelfProblem("This file changed while the dialog was open. Its size is up to date now. Press Share file again if that is right.");
      }
      await share(file, cleanWhy(why), (done, of) => { if (!mine.signal.aborted) setPart(done / of); }, mine.signal, placingOf(groups, placeOf(group, groups.groups)));
    } catch (e) {
      if (!mine.signal.aborted) setError(shelfWords(e));
    } finally { if (!mine.signal.aborted) setPart(undefined); }
  };

  // Whatever stands in the way, the words need not be fetched again.
  const keep = words?.save && bytes && !sending && (typeof facts === "string" || wait || error) ? words.save : undefined;
  const save = async () => {
    if (!keep || !bytes || saving || !name) return;
    setSaving(true);
    try { await keep(fileOf(name, bytes)); }
    catch (e) { setError(shelfWords(e)); }
    finally { setSaving(false); }
  };

  const percent = Math.round((part ?? 0) * 100);
  return <Dialog title={`Share with ${team}`} tells="shelf-says" width={460} onClose={onClose}
    footer={<><Button onClick={onClose}>{typeof facts === "string" ? "Close" : "Cancel"}</Button>
      {keep && <Button disabled={saving || !name} onClick={() => void save()}>{saving ? "Saving…" : "Save as a file"}</Button>}
      {typeof facts !== "string" && <Button kind="primary" disabled={!ready || sending || !!wait || !!misnamed || unnamed(group)} onClick={() => void go()}>{sending ? "Sharing…" : "Share file"}</Button>}</>}>
    <div class="shelf-share">
      {words && bytes ? <>
        {typeof facts === "string" && <Banner tone="warn" role="alert" action={words.closed?.open && <Button size="sm" onClick={words.closed.open}>{words.closed.label}</Button>}>{facts}</Banner>}
        {(ready || keep) && <Field label="File name" value={typed} onInput={(next) => setTyped(next.slice(0, 200))} disabled={sending} error={misnamed} hint={name !== typed.trim() ? `It will be called ${name}` : undefined} />}
        <p class="shelf-quiet">{[words.sent.app && `From ${words.sent.app}`, formatBytes(bytes.length)].filter(Boolean).join(" · ")}</p>
        <FirstLook text={words.sent.text} />
      </> : <div class="shelf-what"><span class="shelf-icon" aria-hidden="true"><Icon name={fileIcon({ kind: "file", name })} size={18} /></span>
        <p><strong>{name}</strong><span class="shelf-size">{ready ? formatBytes(facts.size) : facts === undefined ? "Looking at the file…" : "Not shared"}</span></p></div>}
      {typeof facts === "string" ? <>{!words && <Banner tone="warn" role="alert">{facts}</Banner>}{words && error && <Banner tone="danger" role="alert">{error}</Banner>}</> : <>
        <Field label="Why (optional)" value={why} onInput={(text) => setWhy(text.slice(0, WHY_MAX))} placeholder="Please check the numbers on page 2" disabled={sending} onEnter={() => void go()} />
        {groups.state === "ready" && <GroupPick label="Group (optional)" groups={groups.groups} value={group} disabled={sending} onChange={setGroup} onEnter={() => void go()} />}
        {groups.state === "failed" && <p class="shelf-quiet">Groups can't be opened right now. The file is shared without one, and can be moved to one later.</p>}
        <p id="shelf-says" class="shelf-says">Everyone who can open {team} will see {words ? "these words" : "this copy"}, the file's name, your name and what you write here. They can comment on it and save it. {words ? `Nothing is shared before you press Share file${words.sent.app ? `, and what you have in ${words.sent.app} stays as it is` : ""}.` : "Your own file stays where it is, and its folder isn't shown."}</p>
        {request && <p class="shelf-note" role={request.gone ? "status" : undefined}><Icon name="info" size={13} /><span>{request.gone ? "This request is closed. You can still share the file." : `This answers ${request.name}'s request: “${request.what}”`}</span></p>}
        {draft && <p class="shelf-note"><Icon name="info" size={13} />Your unsaved edits are not in this copy. Save the file first to include them.</p>}
        {onShelf && <p class="shelf-note"><Icon name="info" size={13} /><span>You already share this file. <button type="button" class="shelf-link" onClick={onShelf}>Look at that copy</button> to update it instead.</span></p>}
        {wait && !sending && <p class="shelf-note" role="status"><Icon name="cloudoff" size={13} />{wait}</p>}
        {error && <Banner tone="danger" role="alert">{error}</Banner>}
        {sending && <div class="shelf-sending"><ProgressLine value={part} label={`Sharing ${name}`} /><span aria-hidden="true">{percent}%</span></div>}
      </>}
    </div>
  </Dialog>;
}
