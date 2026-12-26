# Pages in WebKitGTK, driven by lines of JSON on stdin: {"n":1,"page":"a","open":"http://…"} waits until it is loaded, {"n":2,"page":"a","eval":"1+1"},
# {"n":3,"clear":true} forgets the cookies. Each is answered with a line {"n":…,"v":…} or {"n":…,"e":"…"}. All pages share one sign-in.
import gi, json, sys
gi.require_version("Gtk", "3.0"); gi.require_version("WebKit2", "4.1")
from gi.repository import GLib, Gtk, WebKit2
ctx, pages, waits = WebKit2.WebContext.new_ephemeral(), {}, {}
def say(o): sys.stdout.write(json.dumps(o) + "\n"); sys.stdout.flush()
def page(name):
    if name not in pages:
        w = Gtk.OffscreenWindow(); w.set_default_size(1200, 800); v = WebKit2.WebView.new_with_context(ctx); w.add(v); w.show_all()
        def changed(_, e):
            if e == WebKit2.LoadEvent.FINISHED and name in waits: say({"n": waits.pop(name), "v": v.get_uri()})
        v.connect("load-changed", changed); pages[name] = v
    return pages[name]
def line(src, _):
    t = src.readline()
    if not t: Gtk.main_quit(); return False
    o = json.loads(t); n = o["n"]
    if o.get("clear"):
        def done(m, r): m.clear_finish(r); say({"n": n, "v": True})
        ctx.get_website_data_manager().clear(WebKit2.WebsiteDataTypes.COOKIES, 0, None, done); return True
    v = page(o["page"])
    if "open" in o: waits[o["page"]] = n; v.load_uri(o["open"]); return True
    def got(_, r):
        try: x = v.evaluate_javascript_finish(r); t = x.to_json(0); say({"n": n, "v": json.loads(t) if t else None})
        except Exception as e: say({"n": n, "e": str(e)})
    v.evaluate_javascript(o["eval"], -1, None, None, None, got); return True
GLib.io_add_watch(sys.stdin, GLib.PRIORITY_DEFAULT, GLib.IOCondition.IN | GLib.IOCondition.HUP, line); Gtk.main()
