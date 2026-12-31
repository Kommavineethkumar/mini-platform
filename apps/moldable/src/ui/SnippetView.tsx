import type { ComponentChildren } from "preact";
import { Button, ErrorNote, MenuItem, MenuSep, peerHue, peerShape } from "@mini/kit";
import type { CollabPeer } from "@mini/types";
import type { Snippet } from "../core/notebook";
import type { Pin } from "../core/pins";
import type { ExampleRow } from "../core/examples";
import type { Session } from "../core/session";
import type { Inspect } from "./BasicViews";
import { Editor } from "./Editor";
import { MenuButton } from "./MenuButton";
import { Pins } from "./Pins";
import { QuestionView, type QuestionProps } from "./QuestionView";
import { Room, useResultRoom } from "./Room";
import { SnippetResult } from "./SnippetResult";
import { StatusPill } from "./StatusPill";
import { TextSnippet } from "./TextSnippet";
import type { SnippetRun } from "./snippetRuns";

const KIND = { text: "Text", script: "Script", example: "Example" } as const;

interface Props {
  snippet: Snippet;
  index: number;
  count: number;
  run?: SnippetRun;
  /** Examples this snippet defined. */
  examples: ExampleRow[];
  /** What the person may do to it. Left out where the page may only be read. */
  edits?: { write(source: string, from: string): void; move(by: -1 | 1): void; duplicate(): void; remove(): void; /** What its question asks. */ changeQuestion(): void };
  onRun(): void;
  onStop(): void;
  session: Session;
  onInspect: Inspect;
  onOpenTitle(title: string): void;
  /** The question it holds, in the place of its text. */
  asks?: QuestionProps;
  /** What its result was made with, of the answers on the page. */
  answers?: { older: string; missing: string; /** Which answers a result comes from now. */ given?: string };
  /** On a page a team shares. */
  shared?: {
    /** Start with the keyboard in it: this person just added it, or their words moved here. */
    start: boolean;
    /** Someone else is writing in it. */
    writer?: CollabPeer;
    note?: string;
    problem?: string;
    /** What teammates changed in it since this person last looked. */
    news?: ComponentChildren;
    /** The person is in its text, or left it. */
    onWriting(on: boolean): void;
    /** The results people pinned under it, newest first. */
    pins: Pin[];
    /** Absent for a person who may only look. */
    onPin?(): void;
    onUnpin(pin: Pin): Promise<void>;
    /** Looks after the team: can remove anyone's pin. */
    manages?: boolean;
  };
}

const inText = (e: FocusEvent) => (e.target as Element).tagName === "TEXTAREA";

export function SnippetView(p: Props) {
  const { snippet: s, shared, edits } = p;
  const change = edits?.write ?? (() => {});
  const code = s.kind !== "text", name = p.asks ? "Question" : KIND[s.kind];
  const room = useResultRoom(p.run?.state ?? "idle");
  const canUp = p.index > 0;
  const canDown = p.index < p.count - 1;
  return (
    <section class={`sf-snip ${s.kind}`} data-part={s.id} data-peer-hue={shared?.writer && peerHue(shared.writer.hue)} tabIndex={-1} aria-label={`${p.asks ? "Question, snippet" : `${name} snippet`} ${p.index + 1} of ${p.count}`}
      onFocusIn={shared && edits && ((e) => { if (inText(e)) shared.onWriting(true); })} onFocusOut={shared && edits && ((e) => { if (inText(e)) shared.onWriting(false); })}>
      {shared?.writer && <span class="sf-writer"><span class="peer-glyph" aria-hidden="true">{peerShape(shared.writer.hue)}</span><span class="sf-writer-name">{shared.writer.name} is writing here</span></span>}
      <header class="sf-snip-head">
        {code && <span class="sf-kind">{KIND[s.kind]}</span>}
        {code && <Button size="sm" icon="play" onClick={p.onRun} disabled={p.run?.state === "running"}>Run</Button>}
        {edits && (
          <span class="sf-snip-more">
            <MenuButton icon="more" label="More" iconOnly>
              {(close) => (
                <>
                  {canUp && <MenuItem icon="up" onClick={() => { close(); edits.move(-1); }}>Move up</MenuItem>}
                  {canDown && <MenuItem icon="down" onClick={() => { close(); edits.move(1); }}>Move down</MenuItem>}
                  {/* Two of one name would leave scripts with neither. */}
                  {!p.asks && <MenuItem icon="copy" onClick={() => { close(); edits.duplicate(); }}>Duplicate</MenuItem>}
                  {p.asks && <MenuItem icon="edit" onClick={() => { close(); edits.changeQuestion(); }}>Change the question…</MenuItem>}
                  <MenuSep />
                  <MenuItem icon="trash" danger onClick={() => { close(); edits.remove(); }}>{p.asks ? "Delete question" : "Delete snippet"}</MenuItem>
                </>
              )}
            </MenuButton>
          </span>
        )}
      </header>
      {shared?.news}
      {code ? <Editor value={s.source} onChange={change} readOnly={!edits} errorLine={p.run?.state === "error" && (!shared || p.run.source === s.source) ? p.run.line : undefined} onRun={p.onRun} />
        : p.asks ? <QuestionView {...p.asks} />
        : <TextSnippet source={s.source} onChange={change} readOnly={!edits} start={shared?.start} onOpenTitle={p.onOpenTitle} />}
      {shared?.problem && <ErrorNote error={shared.problem} />}
      {shared?.note && <p role="status" class="sf-muted">{shared.note}</p>}
      <Room shows={room.shows}>{p.run && <SnippetResult run={p.run} changed={!!shared && p.run.source !== s.source} older={p.answers?.older} missing={p.answers?.missing} onStop={p.onStop} session={p.session} onInspect={p.onInspect} again={room.again}
        pin={shared?.onPin && { again: shared.pins.some((x) => x.mine), onPress: shared.onPin }} />}</Room>
      {s.kind === "example" && p.examples.length > 0 && (
        <ul class="sf-ex-list" aria-label="Examples in this snippet">
          {p.examples.map((e) => (
            <li><StatusPill status={e.status} /> <span>{e.name}</span>{e.error && <span class="sf-error-text"> {e.error}</span>}</li>
          ))}
        </ul>
      )}
      {code && !!shared?.pins.length && <Pins pins={shared.pins} source={s.source} given={p.answers?.given} run={p.run} session={p.session} onRemove={shared.onPin && shared.onUnpin} all={shared.manages} />}
    </section>
  );
}
