import { useEffect } from "preact/hooks";
import { Button, Icon, IconButton } from "@mini/kit";
import { canOpenInReader, inProgress, statusLine } from "../core/downloads";
import { quietToast, cancelDownload, clearDownloads, downloads, downloadsUnseen, loadDownloads, removeDownload } from "../live";
import { copyText } from "../tabActions";
import { mini } from "../mini";
import { Popup } from "./common";

export function DownloadsPopover({ x, y, onClose }: { x: number; y: number; onClose(): void }) {
  const list = downloads.value;
  useEffect(() => { downloadsUnseen.value = 0; void loadDownloads().then(() => { downloadsUnseen.value = 0; }); }, []);
  const now = Date.now();
  return (
    <Popup label="Downloads" x={x} y={y} width={340} onClose={onClose}>
      <div class="dl-head">
        <span style={{ fontWeight: 650, flex: 1 }}>Downloads</span>
        {list.some((d) => d.state !== "started") && <Button size="sm" kind="ghost" onClick={clearDownloads}>Clear</Button>}
      </div>
      {list.length === 0 && <div class="dl-empty"><Icon name="download" size={18} /><span>No downloads yet</span><span class="muted">Files you download show up here.</span></div>}
      {list.map((d) => (
        <div class="dl-row" key={d.id}>
          <span class="dl-file" aria-hidden="true"><Icon name={d.state === "failed" ? "warn" : "file"} size={16} /></span>
          <div class="dl-main">
            <div class="dl-name" title={d.name}>{d.name}</div>
            <div class="dl-sub" style={{ color: d.state === "failed" ? "var(--danger-ink)" : undefined }}>{statusLine(d, now)}{d.private ? " · Private" : ""}</div>
            {canOpenInReader(d) && <Button size="sm" kind="ghost" onClick={async () => {
              try {
                const result = await mini.intents.send({ intent: "open.file", data: { path: d.path!, mime: "application/pdf" } });
                if (!result.ok && result.status === "error") quietToast(result.error?.message ?? "Reader is unavailable.");
              } catch (e) { quietToast((e as Error).message); }
            }}>Open in Reader</Button>}
            {d.state === "started" && <div class="dl-bar" aria-hidden="true"><span /></div>}
          </div>
          {d.path && d.state === "completed" && <IconButton icon="copy" label={`Copy the location of ${d.name}`} size={14} onClick={async () => mini.ui.toast((await copyText(d.path!)) ? "Location copied" : "Couldn't copy the location")} />}
          {d.state === "started" && <Button size="sm" kind="ghost" onClick={() => void cancelDownload(d.id)}>Cancel</Button>}
          <IconButton icon="x" label={`Remove ${d.name} from the list`} size={13} onClick={() => removeDownload(d.id)} />
        </div>
      ))}
      <div class="dl-foot muted">{inProgress(list) ? `${inProgress(list)} in progress` : "Files are saved to your Downloads folder."}</div>
    </Popup>
  );
}
