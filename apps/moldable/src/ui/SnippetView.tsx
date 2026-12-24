import { Button, ErrorNote, MenuItem, MenuSep, peerHue, peerShape } from "@mini/kit";
import type { CollabPeer } from "@mini/types";
import type { Snippet } from "../core/notebook";
import type { ExampleRow } from "../core/examples";
import { Editor } from "./Editor";
import { MenuButton } from "./MenuButton";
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
  /** Left out where the page may only be read, with onMove and onDelete. */
  onChange?(source: string): void;
  onRun(): void;
  onInspect(value: unknown): void;
  onMove?(by: -1 | 1): void;
  onDelete?(): void;
  onOpenTitle(title: string): void;
  /** On a page a team shares. */
  shared?: {
    /** Start with the keyboard in it: this person just added it, or their words moved here. */
    start: boolean;
    /** Someone else is writing in it. */
    writer?: CollabPeer;
    note?: string;
    problem?: string;
    /** The person is in its text, or left it. */
    onWriting(on: boolean): void;
  };
}

const inText = (e: FocusEvent) => (e.target as Element).tagName === "TEXTAREA";

export function SnippetView(p: Props) {
  const { snippet: s, shared, onChange, onMove, onDelete } = p;
  const change = onChange ?? (() => {});
  const code = s.kind !== "text";
  const canUp = p.index > 0;
  const canDown = p.index < p.count - 1;
  return (
    <section class="sf-snip" data-part={s.id} data-peer-hue={shared?.writer && peerHue(shared.writer.hue)} tabIndex={-1} aria-label={`${KIND[s.kind]} snippet ${p.index + 1} of ${p.count}`}
      onFocusIn={shared && onChange && ((e) => { if (inText(e)) shared.onWriting(true); })} onFocusOut={shared && onChange && ((e) => { if (inText(e)) shared.onWriting(false); })}>
      <header class="sf-snip-head">
        {code && <span class="sf-kind">{KIND[s.kind]}</span>}
        {code && <Button size="sm" icon="play" onClick={p.onRun} disabled={p.run?.state === "running"}>Run</Button>}
        {shared?.writer && <span class="sf-writer"><span class="peer-glyph" aria-hidden="true">{peerShape(shared.writer.hue)}</span> {shared.writer.name} is writing here</span>}
        {onMove && onDelete && (
          <span class="sf-snip-more">
            <MenuButton icon="more" label="More" iconOnly>
              {(close) => (
                <>
                  {canUp && <MenuItem icon="up" onClick={() => { close(); onMove(-1); }}>Move up</MenuItem>}
                  {canDown && <MenuItem icon="down" onClick={() => { close(); onMove(1); }}>Move down</MenuItem>}
                  {(canUp || canDown) && <MenuSep />}
                  <MenuItem icon="trash" danger onClick={() => { close(); onDelete(); }}>Delete snippet</MenuItem>
                </>
              )}
            </MenuButton>
          </span>
        )}
      </header>
      {code ? <Editor value={s.source} onChange={change} readOnly={!onChange} errorLine={p.run?.state === "error" && (!shared || p.run.source === s.source) ? p.run.line : undefined} onRun={p.onRun} />
        : <TextSnippet source={s.source} onChange={change} readOnly={!onChange} start={shared?.start} onOpenTitle={p.onOpenTitle} />}
      {shared?.problem && <ErrorNote error={shared.problem} />}
      {shared?.note && <p role="status" class="sf-muted">{shared.note}</p>}
      {p.run && <SnippetResult run={p.run} changed={!!shared && p.run.source !== s.source} onInspect={p.onInspect} />}
      {s.kind === "example" && p.examples.length > 0 && (
        <ul class="sf-ex-list" aria-label="Examples in this snippet">
          {p.examples.map((e) => (
            <li><StatusPill status={e.status} /> <span>{e.name}</span>{e.error && <span class="sf-error-text"> {e.error}</span>}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
