# PROOF for docs/design/live-pieces.md. Run: xvfb-run -a python3 stack.py (needs PyGObject, GTK 3 and xdotool).
# Mini's Linux layer in miniature (crates/mini-desktop/src/native/pages.rs build_overlay_child, place_gtk): a GtkOverlay whose
# main child is the shell and whose overlay children are the pages. Who gets a press where two pages overlap?
import subprocess, gi
gi.require_version('Gtk','3.0')
from gi.repository import Gtk, Gdk, GLib
hits=[]
win=Gtk.Window(type=Gtk.WindowType.POPUP); win.set_default_size(600,400); win.move(0,0)
ov=Gtk.Overlay(); ov.add(Gtk.EventBox()); win.add(ov)
pos={}
def child(ov,w,a):
    r=pos.get(w)
    if r is None: return False
    a.x,a.y,a.width,a.height=r; return True
ov.connect('get-child-position',child)
def page(name,r):
    e=Gtk.EventBox(); e.set_visible_window(True); e.set_halign(Gtk.Align.FILL); e.set_valign(Gtk.Align.FILL); pos[e]=r
    e.add_events(Gdk.EventMask.BUTTON_PRESS_MASK); e.connect('button-press-event',lambda *_:hits.append(name) or True)
    ov.add_overlay(e); e.show(); return e
win.show_all()
def pump(ms=120):
    done=[]; GLib.timeout_add(ms,lambda:done.append(1))
    while not done: Gtk.main_iteration_do(True)
def click(x,y):
    hits.clear(); subprocess.run(['xdotool','mousemove',str(x),str(y),'click','1'],check=True); pump(); return hits[:]
host=page('host',(0,0,600,400)); piece=page('piece',(150,40,300,60)); pump(300)
print('piece opened after the page:   press on the piece ->',click(300,70),' beside it ->',click(300,300))
host.destroy(); host=page('host',(0,0,600,400)); pump(300)
print('page opened again (woken tab): press on the piece ->',click(300,70))
ov.reorder_overlay(piece,-1); pump(300)
print('piece raised:                  press on the piece ->',click(300,70),' beside it ->',click(300,300))
pos[piece]=(150,200,300,60); ov.queue_resize(); piece.queue_resize(); pump(300)
print('piece moved:                   old place ->',click(300,70),' new place ->',click(300,230))
