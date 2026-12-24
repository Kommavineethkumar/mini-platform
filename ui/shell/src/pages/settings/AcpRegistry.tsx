// Settings › Models › Find more assistants: the official ACP Registry as a list to search ("/" jumps to it, Esc clears it), a few rows
// at a time, with a question before one is added.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Empty, Field, Kbd, Pill } from "@mini/kit";
import { useAction, useLoad } from "../common/hooks";
import { STOPS_FROM, useRowStops } from "../common/rowStops";
import { ConfirmDialog, ErrorState, Loading } from "../common/ui";
import { plainReason } from "./assistantWords";
import { Setting, SettingGroup } from "./SettingsUi";
import { useSlashFind } from "./slashFind";
import "./settingsPages.css";

export interface AcpRegistryRow {
  id: string;
  name: string;
  version: string;
  description: string;
  distribution: "npx" | "uvx" | null;
}

export interface AcpRegistryProps {
  list: () => Promise<readonly AcpRegistryRow[]>;
  register: (id: string) => Promise<unknown>;
  /** The names of the assistants already registered here: the host registers one from the registry under its own name. */
  added?: readonly string[];
}

/** Rows drawn before "Show all": the registry lists dozens, and a card shows about six. */
export const REGISTRY_SHOWN = 6;

/** The rows whose name, id or description holds every word typed; a blank search keeps them all. */
export function matchRegistry(rows: readonly AcpRegistryRow[], query: string): readonly AcpRegistryRow[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return rows;
  return rows.filter((row) => {
    const hay = `${row.name} ${row.id} ${row.description}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** The line under the search: how many there are, or how many match. */
export function registryCount(shown: number, total: number, query: string): string {
  if (!query.trim()) return `${total} ${total === 1 ? "assistant" : "assistants"}`;
  return shown ? `${shown} of ${total} ${total === 1 ? "assistant" : "assistants"} match` : "";
}

export function AcpRegistry({ list, register, added = [] }: AcpRegistryProps) {
  const catalog = useLoad(list);
  const action = useAction();
  const [query, setQuery] = useState("");
  const [all, setAll] = useState(false);
  const [selected, setSelected] = useState<AcpRegistryRow>();
  const [said, setSaid] = useState("");
  const findBox = useRef<HTMLDivElement>(null);
  const findInput = () => findBox.current?.querySelector("input");
  useSlashFind(findBox, () => selected !== undefined); // "/" jumps to the search, unless the question is up
  const total = catalog.data?.length ?? 0;
  const rows = matchRegistry(catalog.data ?? [], query);
  const shown = all ? rows : rows.slice(0, REGISTRY_SHOWN);
  const search = (v: string) => { setQuery(v); setAll(false); };
  // "Show all" goes with the press: the keyboard goes to the first assistant it brought, not to the end of the list.
  const brought = useRef(false);
  const showAll = () => { brought.current = true; setAll(true); };
  useLayoutEffect(() => {
    if (!brought.current) return;
    brought.current = false;
    const more = [...findBox.current?.parentElement?.querySelectorAll<HTMLElement>(".set-row") ?? []].slice(REGISTRY_SHOWN);
    more.map((r) => r.querySelector<HTMLElement>("button:not(:disabled)")).find(Boolean)?.focus();
  });
  const clear = () => { search(""); findInput()?.focus(); };
  useRowStops(() => findBox.current?.parentElement, ".set-row", shown.length > STOPS_FROM);

  async function confirm(row: AcpRegistryRow) {
    const result = await action.run(() => register(row.id));
    if (result === undefined) return;
    setSaid(`${row.name} is added.`);
    setSelected(undefined);
  }

  return (
    <SettingGroup id="acp-registry" title="Assistants you can add" sub="Made by others, from a public list. Add only ones you trust.">
      <span class="sr-only" role="status">{said}</span>
      {catalog.loading && !catalog.data ? <Loading />
        : catalog.error && !catalog.data ? <ErrorState title="Mini cannot load the list of assistants" error={plainReason(catalog.error)} cause={catalog.cause} onRetry={catalog.reload} safe="Nothing was installed or changed." />
        : <>
          {/* biome-ignore lint/a11y/noStaticElementInteractions: Escape in the field inside clears it, as in Settings search; the box itself is not a control */}
          <div class="acp-find" ref={findBox}
            onKeyDown={(e) => { if (e.key === "Escape" && query && !e.isComposing && e.target instanceof HTMLInputElement) { e.preventDefault(); e.stopPropagation(); search(""); } }}>
            <Field ariaLabel="Search assistants" placeholder="Search assistants" icon="search" value={query} onInput={search}
              trailing={query === "" ? <span class="muted" title="Press / to search" aria-hidden="true" style={{ display: "inline-flex", pointerEvents: "none" }}><Kbd>/</Kbd></span> : undefined} />
            <div class="muted acp-count" aria-live="polite">{registryCount(rows.length, total, query)}</div>
          </div>
          {shown.map((row) => (
            <Setting key={row.id} title={row.name} sub={row.description}
              control={added.includes(row.name) ? <Pill kind="ok" dot>Added</Pill>
                : row.distribution ? <Button size="sm" label={`Add ${row.name}`} disabled={action.busy} onClick={() => {
                  action.setError(undefined);
                  setSaid("");
                  setSelected(row);
                }}>Add</Button>
                : <span class="muted">Not available here</span>} />
          ))}
          {rows.length > shown.length && <div class="acp-more"><Button size="sm" kind="ghost" onClick={showAll}>{`Show all ${rows.length}`}</Button></div>}
          {!rows.length && (query.trim()
            ? <Empty icon="search" title={`No assistant matches “${query.trim()}”`} sub="Try a shorter word." action={<Button kind="ghost" onClick={clear}>Clear search</Button>} />
            : <Empty icon="agent" title="The list is empty" />)}
        </>}
      {selected && (
        <ConfirmDialog title={`Add ${selected.name}?`}
          sub={`Version ${selected.version}`}
          confirm="Add assistant"
          busyLabel="Adding…"
          busy={action.busy}
          error={plainReason(action.error)}
          onClose={() => { if (!action.busy) setSelected(undefined); }}
          onConfirm={() => { if (!action.busy) void confirm(selected); }}>
          <p title={`Started with ${selected.distribution}`}>It downloads and runs code made by others on this computer. Add only assistants you trust.</p>
        </ConfirmDialog>
      )}
    </SettingGroup>
  );
}
