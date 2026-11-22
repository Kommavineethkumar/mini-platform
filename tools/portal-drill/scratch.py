"""Where the portal drills may write, and the only way they delete.

A drill wipes and recreates its working dir on every run. `prepare` refuses unless the scratch dir sits under a temp
location and the working dir is either absent or one a drill created (it holds SENTINEL). A typo or a flag read as a
path (`drill.py --help` once wiped `--help/drill`) is refused before anything is touched.
"""
import os, shutil, sys, tempfile

SENTINEL = ".mini-portal-drill"


def temp_roots():
    """Real paths of the places a scratch dir may live: the system temp dir, $TMPDIR, /tmp. A scratch dir must sit strictly
    inside one, so none of these (nor a parent of one) can be handed in and emptied."""
    seen = []
    for p in (tempfile.gettempdir(), os.environ.get("TMPDIR"), "/tmp"):
        if p and os.path.isdir(p):
            r = os.path.realpath(p)
            if r not in seen:
                seen.append(r)
    return seen


def check_scratch(scratch):
    """The real path of `scratch`, or SystemExit when it is not strictly inside a temp root."""
    if not scratch or scratch.startswith("-"):
        raise SystemExit(f"refusing scratch dir {scratch!r}: give a directory under a temp location, e.g. $(mktemp -d)")
    real = os.path.realpath(scratch)
    roots = temp_roots()
    if real in roots:
        raise SystemExit(f"refusing scratch dir {scratch!r}: it is a temp root itself; make one inside it with $(mktemp -d)")
    for root in roots:
        if real.startswith(root + os.sep):
            return real
    raise SystemExit(f"refusing scratch dir {scratch!r} ({real}): it is not inside a temp location ({', '.join(temp_roots())}); use $(mktemp -d)")


def prepare(scratch, name):
    """Empty SCRATCH/name for a run and return its path. Deletes only a dir that carries SENTINEL."""
    base = check_scratch(scratch)
    work = os.path.join(base, name)
    if os.path.islink(work):
        raise SystemExit(f"refusing to clear {work}: it is a symlink")
    if os.path.exists(work):
        if not os.path.isfile(os.path.join(work, SENTINEL)):
            raise SystemExit(f"refusing to clear {work}: it was not made by a portal drill (no {SENTINEL} inside); remove it yourself or pick another scratch dir")
        shutil.rmtree(work)
    os.makedirs(work)
    with open(os.path.join(work, SENTINEL), "w") as f:
        f.write("made by tools/portal-drill; safe to delete\n")
    return work


def self_test():
    """Exercise the guard on throwaway dirs. Returns the number of failures."""
    fails = []

    def expect(name, fn, refused):
        try:
            fn()
            ok = not refused
        except SystemExit:
            ok = refused
        print(("PASS " if ok else "FAIL ") + name, flush=True)
        if not ok:
            fails.append(name)

    base = tempfile.mkdtemp(prefix="portal-drill-selftest-")
    try:
        expect("a flag is not a scratch dir", lambda: check_scratch("--help"), True)
        expect("an empty scratch dir is refused", lambda: check_scratch(""), True)
        expect("the home dir is refused", lambda: check_scratch(os.path.expanduser("~")), True)
        expect("a temp root itself is refused", lambda: check_scratch(tempfile.gettempdir()), True)
        expect("a path outside temp is refused", lambda: check_scratch(os.path.join(os.path.expanduser("~"), "drill-scratch")), True)
        expect("a fresh dir under temp is accepted", lambda: prepare(base, "drill"), False)
        expect("a dir it made is cleared and reused", lambda: prepare(base, "drill"), False)
        foreign = os.path.join(base, "foreign")
        os.makedirs(foreign)
        with open(os.path.join(foreign, "keep.txt"), "w") as f:
            f.write("not the drill's")
        expect("a dir it did not make is refused", lambda: prepare(base, "foreign"), True)
        expect("... and left intact", lambda: None if os.path.isfile(os.path.join(foreign, "keep.txt")) else sys.exit(1), False)
        os.symlink(foreign, os.path.join(base, "link"))
        expect("a symlinked work dir is refused", lambda: prepare(base, "link"), True)
    finally:
        shutil.rmtree(base, ignore_errors=True)
    print(f"\nself-test: {10 - len(fails)}/10 passed; failed: {fails}")
    return len(fails)
