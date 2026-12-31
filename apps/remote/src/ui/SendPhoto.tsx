// "Photo" beside Paste on the phone: pick or take one, and it lands in Pictures on the computer.
import { useRef, useState } from "preact/hooks";
import { Button, Icon } from "@mini/kit";
import { FILES_APP_ID, isObj } from "../model";
import { PHOTOS_MAX, PICTURE_KEEP, photoName, photoProblem, photosSaid, readyPhoto, type ReadyPhoto } from "../photo";
import type { RemoteCtl } from "./state";

export interface PhotoSend { busy: boolean; said: string; path: string; send(files: File[]): Promise<void>; /** Those that did not go, still on the phone. */ rest: number; /** That is all of them. */ all: boolean; sendRest(): Promise<void> }
interface Named { file: File; name: string }

export function usePhotoSend(ctl: RemoteCtl, ready: (f: Blob) => Promise<ReadyPhoto> = readyPhoto): PhotoSend {
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState("");
  const [path, setPath] = useState("");
  const [rest, setRest] = useState<Named[]>([]);
  const [all, setAll] = useState(false);
  const go = async (files: Named[], note = "") => {
    if (!files.length || busy) return;
    ctl.haptic();
    setBusy(true);
    setPath("");
    setRest([]);
    const left: Named[] = [];
    let kept = 0, smaller = false, why = "", open = 0, last = "", ask = false;
    for (const [i, one] of files.entries()) {
      setSaid(files.length > 1 ? `Sending photo ${i + 1} of ${files.length}…` : "Sending the photo…");
      try {
        const p = await ready(one.file);
        const r = await ctl.send({ op: "invoke_action", action: PICTURE_KEEP, input: { name: one.name, mediaType: p.mediaType, data: p.data } }, "photo");
        // The rest would each ask as well. They stay here until this one has its answer.
        if (r.ok && r.status === "pending") { ask = true; left.push(...files.slice(i + 1)); break; }
        if (!r.ok) {
          const code = r.error?.code;
          if (code === "timeout") open = i + 1;
          why ||= photoProblem(r.error?.message);
          // The computer is away: it is so for the others too, and each would take half a minute to find out.
          if (code === "timeout" || code === "network_error" || code === "unauthorized" || code === "stale_link") { left.push(...files.slice(i)); break; }
          left.push(one);
          continue;
        }
        kept++;
        smaller ||= p.smaller;
        if (isObj(r.output) && typeof r.output.path === "string") last = r.output.path;
      } catch (e) { left.push(one); why ||= e instanceof Error ? e.message : ""; }
    }
    setPath(last);
    setRest(left);
    setAll(left.length === files.length);
    setSaid(ask ? [kept ? photosSaid(kept, 0, smaller) : "", kept || left.length ? "One waits for a yes on your computer." : "Waiting for a yes on your computer.", left.length ? "Send the rest after that." : ""].filter(Boolean).join(" ")
      : (kept && open ? `${photosSaid(kept, 0, smaller)} No answer came for photo ${open}, so look for it there before you send the rest.` : photosSaid(kept, left.length, smaller, why)) + note);
    setBusy(false);
  };
  const send = (picked: File[]) => {
    const files = picked.slice(0, PHOTOS_MAX), at = new Date();
    return go(files.map((file, i) => ({ file, name: photoName(at, i, files.length) })), picked.length > PHOTOS_MAX ? ` ${PHOTOS_MAX} go at a time, so send the rest next.` : "");
  };
  return { busy, said, path, send, rest: rest.length, all, sendRest: () => go(rest) };
}

export function PhotoButton({ photo, disabled }: { photo: PhotoSend; disabled?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" class="tb-btn" disabled={disabled || photo.busy} onClick={() => input.current?.click()}><Icon name="image" size={14} />Photo</button>
      <input ref={input} type="file" accept="image/*" multiple hidden aria-hidden="true" tabIndex={-1}
        onChange={(e) => { const el = e.currentTarget, files = [...(el.files ?? [])]; el.value = ""; void photo.send(files); }} />
    </>
  );
}

export function PhotoSaid({ ctl, photo }: { ctl: RemoteCtl; photo: PhotoSend }) {
  return (
    <div class={`photo-said${photo.said ? "" : " empty"}`}>
      <p role="status">{photo.said}</p>
      {photo.rest > 0 && !photo.busy && <Button size="sm" onClick={() => void photo.sendRest()}>{photo.all ? "Try again" : "Send the rest"}</Button>}
      {photo.path && !photo.busy && (
        <Button kind="ghost" size="sm" onClick={() => { ctl.haptic(); void ctl.send({ op: "focus_app", appId: FILES_APP_ID, viewId: "main", openIfClosed: true, params: { path: photo.path } }, "photo:show"); }}>Show it on the computer</Button>
      )}
    </div>
  );
}
