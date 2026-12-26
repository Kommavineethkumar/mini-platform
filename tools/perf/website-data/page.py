# Loads addresses one after another in WebKitGTK and says when the data was on the last page (ms), in one browser. Argument "repeat N" keeps the browser.
import gi, sys, time, json
gi.require_version("Gtk", "3.0"); gi.require_version("WebKit2", "4.1")
from gi.repository import Gtk, WebKit2, GLib
base, how, times = sys.argv[1], sys.argv[2], int(sys.argv[3])
steps = {"cold": ["/", sys.argv[4]], "warm": [sys.argv[4]]}[how]
w = Gtk.OffscreenWindow(); w.set_default_size(1200, 800); v = WebKit2.WebView.new_with_context(WebKit2.WebContext.new_ephemeral()); w.add(v); w.show_all()
out, state = [], {"i": 0, "n": 0, "t": 0.0}
def go():
    if state["i"] == 0: state["t"] = time.time()
    v.load_uri(base + steps[state["i"]])
def look():
    def got(_, r):
        try: rows = int(v.evaluate_javascript_finish(r).to_double())
        except Exception: rows = 0
        if rows >= 6:
            out.append((time.time() - state["t"]) * 1000); state["n"] += 1; state["i"] = 0
            if state["n"] >= times: print(json.dumps([round(x) for x in out])); Gtk.main_quit()
            else: v.load_uri("about:blank"); GLib.timeout_add(200, lambda: go() and False)
        else: GLib.timeout_add(5, lambda: look() and False)
    v.evaluate_javascript("document.querySelectorAll('td').length/2", -1, None, None, None, got)
def changed(_, e):
    if e != WebKit2.LoadEvent.FINISHED or v.get_uri() == "about:blank": return
    if state["i"] < len(steps) - 1: state["i"] += 1; go()
    else: look()
v.connect("load-changed", changed); go(); Gtk.main()
