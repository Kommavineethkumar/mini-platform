// The worker's half of "Save to Notes": the Browser tab a capture came from, passed on by Notes' own capture view.
//
// A capture another app sends straight to `notes.create.v1` names its tab in `kinFrom`, and the worker keeps it only when the
// host says the Browser made the call (`captureSource` in worker.ts). A capture that goes through the sheet is saved by Notes
// itself, after the person pressed Save, so the worker sees Notes as the caller. The view then passes on what Mini told it:
// the shell stamps `openView` params' `kinFrom` with the calling app (`stampKinSource`) and the host stamps an intent's `from`,
// and capture.ts keeps the link only when that app is the Browser. Here it is taken only from Notes itself (`actor` the app the
// host stamped as Notes), like `forkOf`: `kinSource` is not in the manifest, so an agent or another app cannot pass it, and
// one that tries is ignored. A bad id or page is dropped, never an error.
import { KIN_SOURCE_FIELD, kinCitedPage, kinSourceOf } from "@mini/types";
import { APP_ID, type NoteSource } from "../core";
import { CAPTURE_SOURCE_APP } from "./capture";

export function relayedSource(kinSource: unknown, actor: unknown): NoteSource | undefined {
  const a = actor as { kind?: unknown; appId?: unknown } | null | undefined;
  if (a?.kind !== "app" || a.appId !== APP_ID) return undefined;
  const s = kinSource as { id?: unknown; appId?: unknown; page?: unknown } | null | undefined;
  if (!s || typeof s !== "object" || s.appId !== CAPTURE_SOURCE_APP) return undefined;
  const link = kinSourceOf({ [KIN_SOURCE_FIELD]: { id: s.id, appId: s.appId } });
  if (link?.appId !== CAPTURE_SOURCE_APP) return undefined;
  const page = kinCitedPage(s.page);
  return page ? { appId: link.appId, id: link.id, page } : { appId: link.appId, id: link.id };
}
