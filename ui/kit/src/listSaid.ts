// A list drawn without bullets is still a list. WebKit, which Mini draws with on Mac and Linux, takes a <ul> or <ol> whose
// markers are hidden for mere layout, so a screen reader says neither "list, 5 items" nor "2 of 5" in it, and most lists here
// hide theirs. A written role keeps it one. It is given here, to every list as it is made, so that no view has to remember it;
// a list that has a role of its own (a listbox, a menu) keeps that one.
import { options, type VNode } from "preact";

const before = options.vnode;
options.vnode = (v: VNode) => {
  if (v.type === "ul" || v.type === "ol") {
    const p = v.props as { role?: string | null };
    if (p.role === undefined || p.role === null) p.role = "list";
  }
  before?.(v);
};
