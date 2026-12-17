import { useRef, useState } from "preact/hooks";
import { Button, Empty, Field, Kbd } from "@mini/kit";
import { useAction, useLoad } from "../common/hooks";
import { ConfirmDialog, ErrorState, Loading } from "../common/ui";
import { Setting, SettingGroup } from "./SettingsUi";
import { useSlashFind } from "./slashFind";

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
}

export function AcpRegistry({ list, register }: AcpRegistryProps) {
  const catalog = useLoad(list);
  const action = useAction();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<AcpRegistryRow>();
  const [registered, setRegistered] = useState<ReadonlySet<string>>(() => new Set());
  const findBox = useRef<HTMLDivElement>(null);
  useSlashFind(findBox, () => selected !== undefined); // "/" jumps to the search, unless the Register question is up
  const term = query.trim().toLowerCase();
  const rows = catalog.data?.filter((row) =>
    [row.name, row.id, row.description].some((value) => value.toLowerCase().includes(term)),
  );

  async function confirm(row: AcpRegistryRow) {
    const result = await action.run(() => register(row.id));
    if (result !== undefined) {
      setRegistered((current) => new Set(current).add(row.id));
      setSelected(undefined);
    }
  }

  return (
    <SettingGroup id="acp-registry" title="Assistants you can add" sub="Third-party agents from the official ACP Registry.">
      {catalog.loading ? <Loading />
        : catalog.error ? <ErrorState title="Mini cannot load the ACP Registry" error={catalog.error} cause={catalog.cause} onRetry={catalog.reload} safe="Nothing was installed or changed." />
        : <>
          <Setting title="Search agents" control={<div ref={findBox}><Field ariaLabel="Search agents" value={query} onInput={setQuery}
            trailing={query === "" ? <span class="muted" title="Press / to search" aria-hidden="true" style={{ display: "inline-flex", pointerEvents: "none" }}><Kbd>/</Kbd></span> : undefined} /></div>} />
          {rows?.length ? rows.map((row) => (
            <Setting key={row.id} title={row.name} sub={row.description}
              control={registered.has(row.id) ? <span role="status">Registered</span>
                : row.distribution ? <Button size="sm" label={`Register ${row.name}`} disabled={action.busy} onClick={() => {
                  action.setError(undefined);
                  setSelected(row);
                }}>Register</Button>
                : <span class="muted">Unavailable on this host</span>} />
          )) : <Empty icon="search" title={term ? "No matching agents" : "No agents in the catalog"} />}
        </>}
      {selected && (
        <ConfirmDialog title={`Register ${selected.name}?`}
          sub={`Registry version ${selected.version} · ${selected.distribution}`}
          confirm="Register agent"
          busy={action.busy}
          error={action.error}
          onClose={() => { if (!action.busy) setSelected(undefined); }}
          onConfirm={() => { if (!action.busy) void confirm(selected); }}>
          <p>Using this registration can download and run third-party code on your Mini host.</p>
        </ConfirmDialog>
      )}
    </SettingGroup>
  );
}
