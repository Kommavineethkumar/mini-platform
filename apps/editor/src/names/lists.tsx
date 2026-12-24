// The lists, fetched when they are first opened.
import type { ComponentProps, ComponentType } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { NameFind } from "./NameFind";
import type { RenamePanel } from "./RenamePanel";
import type { UsesPanel } from "./UsesPanel";

/**
 * Not `lazyModule`: that one would put the list in place anew when it has loaded and the Editor draws again (as LazyParts says).
 * `ready`: it can be drawn in the same turn it is asked for, so no key is lost between one field and the next.
 */
function late<P extends object>(load: () => Promise<ComponentType<P>>) {
  let loaded: ComponentType<P> | undefined;
  const ready = (): Promise<void> => (loaded ? Promise.resolve() : load().then((c) => { loaded = c; }));
  function Late(props: P & { onFail(): void }) {
    const [, drawn] = useState(0), fail = useRef(props.onFail); fail.current = props.onFail;
    useEffect(() => { if (loaded) return; let here = true; ready().then(() => { if (here) drawn(1); }, () => { if (here) fail.current(); }); return () => { here = false; }; }, []);
    const List = loaded;
    return List ? <List {...props} /> : null;
  }
  return Object.assign(Late, { ready });
}
export const LateUses = late<ComponentProps<typeof UsesPanel>>(() => import("./UsesPanel").then((m) => m.UsesPanel));
export const LateRename = late<ComponentProps<typeof RenamePanel>>(() => import("./RenamePanel").then((m) => m.RenamePanel));
export const LateFind = late<ComponentProps<typeof NameFind>>(() => import("./NameFind").then((m) => m.NameFind));
