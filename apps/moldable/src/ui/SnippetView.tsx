import { Button, MenuItem, MenuSep } from "@mini/kit";
import type { Snippet } from "../core/notebook";
import type { ExampleRow } from "../core/examples";
import type { Session } from "../core/session";
import type { Inspect } from "./BasicViews";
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
  onChange(source: string): void;
  onRun(): void;
  session: Session;
  onInspect: Inspect;
  onMove(by: -1 | 1): void;
  onDuplicate(): void;
  onDelete(): void;
  onOpenTitle(title: string): void;
}

export function SnippetView(p: Props) {
  const { snippet: s } = p;
  const code = s.kind !== "text";
  const canUp = p.index > 0;
  const canDown = p.index < p.count - 1;
  return (
    <section class={`sf-snip ${s.kind}`} tabIndex={-1} aria-label={`${KIND[s.kind]} snippet ${p.index + 1} of ${p.count}`}>
      <header class="sf-snip-head">
        {code && <span class="sf-kind">{KIND[s.kind]}</span>}
        {code && <Button size="sm" icon="play" onClick={p.onRun} disabled={p.run?.state === "running"}>Run</Button>}
        <span class="sf-snip-more">
          <MenuButton icon="more" label="More" iconOnly>
            {(close) => (
              <>
                {canUp && <MenuItem icon="up" onClick={() => { close(); p.onMove(-1); }}>Move up</MenuItem>}
                {canDown && <MenuItem icon="down" onClick={() => { close(); p.onMove(1); }}>Move down</MenuItem>}
                <MenuItem icon="copy" onClick={() => { close(); p.onDuplicate(); }}>Duplicate</MenuItem>
                <MenuSep />
                <MenuItem icon="trash" danger onClick={() => { close(); p.onDelete(); }}>Delete snippet</MenuItem>
              </>
            )}
          </MenuButton>
        </span>
      </header>
      {code ? <Editor value={s.source} onChange={p.onChange} errorLine={p.run?.state === "error" ? p.run.line : undefined} onRun={p.onRun} />
        : <TextSnippet source={s.source} onChange={p.onChange} onOpenTitle={p.onOpenTitle} />}
      {p.run && <SnippetResult run={p.run} session={p.session} onInspect={p.onInspect} />}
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
