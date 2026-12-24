// "Photo" beside Paste on the phone: pick or take one, and it lands in Pictures on the computer.
import { useRef, useState } from "preact/hooks";
import { Button, Icon } from "@mini/kit";
import { FILES_APP_ID, isObj } from "../model";
import { PHOTOS_MAX, PICTURE_KEEP, photoName, photoProblem, photosSaid, readyPhoto, type ReadyPhoto } from "../photo";
import type { RemoteCtl } from "./state";

export interface PhotoSend { busy: boolean; said: string; path: string; send(files: File[]): Promise<void> }

export function usePhotoSend(ctl: RemoteCtl, ready: (f: Blob) => Promise<ReadyPhoto> = readyPhoto): PhotoSend {
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState("");
  const [path, setPath] = useState("");
  const send = async (picked: File[]) => {
    const files = picked.slice(0, PHOTOS_MAX);
    if (!files.length || busy) return;
    ctl.haptic();
    setBusy(true);
    setPath("");
    const at = new Date();
    let kept = 0, failed = 0, smaller = false, why = "", last = "";
    for (const [i, file] of files.entries()) {
      setSaid(files.length > 1 ? `Sending photo ${i + 1} of ${files.length}…` : "Sending the photo…");
      try {
        const p = await ready(file);
        const r = await ctl.send({ op: "invoke_action", action: PICTURE_KEEP, input: { name: photoName(at, i, files.length), mediaType: p.mediaType, data: p.data } }, "photo");
        if (r.ok && r.status === "pending") { setSaid("Waiting for a yes on your computer."); setBusy(false); return; }
        if (!r.ok) throw new Error(photoProblem(r.error?.message));
        kept++;
        smaller ||= p.smaller;
        if (isObj(r.output) && typeof r.output.path === "string") last = r.output.path;
      } catch (e) { failed++; why ||= e instanceof Error ? e.message : ""; }
    }
    setPath(last);
    setSaid(photosSaid(kept, failed, smaller, why) + (picked.length > PHOTOS_MAX ? ` ${PHOTOS_MAX} go at a time, so send the rest next.` : ""));
    setBusy(false);
  };
  return { busy, said, path, send };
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
      {photo.path && !photo.busy && (
        <Button kind="ghost" size="sm" onClick={() => { ctl.haptic(); void ctl.send({ op: "focus_app", appId: FILES_APP_ID, viewId: "main", openIfClosed: true, params: { path: photo.path } }, "photo:show"); }}>Show it on the computer</Button>
      )}
    </div>
  );
}
