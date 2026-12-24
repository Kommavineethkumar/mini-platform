//! Unfold from the Dock, on screen (macOS): a window over the whole screen that takes no clicks, with Mini's flower
//! drawn in Core Animation layers. The motion is unfold_dock.rs's frames, handed to Core Animation as keyframes, so it
//! runs at the display's own rate while Mini is still starting: nothing here waits for the event loop.
//!
//! From the back:
//!
//! - `soft`: the system's own blur of whatever is on the screen (an `NSVisualEffectView`), faded in and out. It has the
//!   system's slight tint and no colour of ours. Left out when Reduce transparency is on (it would be a solid sheet) and in
//!   Low Power Mode.
//! - `stage` (flipped, so its geometry reads like the page's: y grows downwards), and in it:
//!   - `glow` and `ring`: the light that wells up along the Dock's edge, and the ring of it that crosses the screen.
//!   - `motes`: the grains of pollen, each with its own small light.
//!   - `hold` > `halo` and `body`: the flower, in the 64-unit box the mark is drawn in. `hold` breathes while Mini is still
//!     loading; `body` carries the flight. In it the mark itself, from its own numbers (unfold_dock.rs `MARK_*`, checked
//!     against assets/brand/mini/icon.svg): six petals, the centre and the eyes. A petal is a box that turns round the
//!     flower's middle with what it lays on the one below, and its gradient, in it.
//!   - `sheet`: the warm glass, clipped to its rounded rectangle, which spreads from the flower's centre, in front of it,
//!     to the window. Its bounds start where it is, so the warm wash and the light inside it (both as large as the
//!     screen) stay put on the screen while it grows, wherever it starts.
//!
//! While the flower is out of the Dock, Mini's Dock icon shows a faint ghost of it (icon.rs); it gets its own icon back as
//! the window opens.
//!
//! A click anywhere or a key ends it at once: the monitors fade the stage from inside their handler, and the event loop
//! then lets the window show the normal way.

use std::cell::Cell;
use std::path::Path;
use std::ptr::NonNull;
use std::rc::Rc;
use std::time::Instant;

use block2::RcBlock;
use objc2::rc::{autoreleasepool, Retained};
use objc2::runtime::AnyObject;
use objc2::{MainThreadMarker, MainThreadOnly};
use objc2_app_kit::{
    NSAppearance, NSAppearanceCustomization, NSAppearanceNameDarkAqua, NSApplicationActivationPolicy, NSBackingStoreType, NSColor, NSEvent, NSEventMask,
    NSScreen, NSVisualEffectBlendingMode, NSVisualEffectMaterial, NSVisualEffectState, NSVisualEffectView, NSWindow, NSWindowCollectionBehavior,
    NSWindowStyleMask, NSWorkspace,
};
use objc2_core_foundation::{CGPoint, CGRect, CGSize};
use objc2_core_graphics::CGColor;
use objc2_foundation::{ns_string, NSArray, NSBundle, NSNumber, NSRect, NSString, NSUserDefaults, NSValue};
use objc2_quartz_core::{
    kCACornerCurveContinuous, kCAFillModeBoth, kCAFillModeForwards, kCAGradientLayerRadial, kCAMediaTimingFunctionEaseInEaseOut, CABasicAnimation,
    CACurrentMediaTime, CAGradientLayer, CAKeyframeAnimation, CALayer, CAMediaTiming, CAMediaTimingFunction, CATransaction, CATransform3D,
    NSValueCATransform3DAdditions,
};
use tao::window::Window;

use crate::magnet::Rect;
use crate::unfold_dock::{self as plan_mod, DockPrefs, Edge, Flight, Frame, Light, Look, Part, Plan, Pref, Screen, Step};

/// Keyframes per second (Core Animation draws in between at the display's rate).
const FPS: f64 = 60.0;
/// Frames per second for the pollen: many small things that drift.
const FPS_MOTES: f64 = 30.0;
/// How much sharper than the screen the flower's layers are drawn: it is nearer, so larger, at the screen's edge. (As it
/// opens it grows past that, going by and fading.)
const SHARP: f64 = 1.25;
/// How much of the system's blur there is at its most: some of the sharp desktop stays, so that it is only out of focus.
const SOFT: f64 = 0.85;

struct Layers {
    /// The layer of the view that softens the desktop, when there is one.
    soft: Option<Retained<CALayer>>,
    stage: Retained<CALayer>,
    sheet: Retained<CALayer>,
    light: Retained<CALayer>,
    glow: Retained<CAGradientLayer>,
    ring: Retained<CAGradientLayer>,
    motes: Vec<Retained<CAGradientLayer>>,
    hold: Retained<CALayer>,
    halo: Retained<CAGradientLayer>,
    body: Retained<CALayer>,
    petals: Vec<Retained<CALayer>>,
    core: Retained<CALayer>,
    eyes: Retained<CALayer>,
}

/// The opening on screen, and where it is in its steps.
pub(crate) struct Overlay {
    window: Retained<NSWindow>,
    layers: Layers,
    plan: Plan,
    /// Core Animation's clock when the flight started (the frames' 0).
    base: f64,
    flight: Flight,
    skipped: Rc<Cell<bool>>,
    monitors: Vec<Retained<AnyObject>>,
    painted: bool,
    started_ms: u128,
    /// Mini's Dock icon is showing its empty tile (until the window opens, or the opening is ended).
    ghost: bool,
}

fn rgb(c: [u8; 3], a: f64) -> objc2_core_foundation::CFRetained<CGColor> {
    CGColor::new_generic_rgb(c[0] as f64 / 255.0, c[1] as f64 / 255.0, c[2] as f64 / 255.0, a)
}

/// `c` mixed towards white (`t` > 0) or black (`t` < 0).
fn shade(c: [u8; 3], t: f64) -> [u8; 3] {
    c.map(|v| {
        let v = v as f64;
        (if t >= 0.0 { v + (255.0 - v) * t } else { v * (1.0 + t) }).round().clamp(0.0, 255.0) as u8
    })
}

fn paint(layer: &CAGradientLayer, stops: &[([u8; 3], f64, f64)]) {
    let colors: Vec<_> = stops.iter().map(|&(c, a, _)| rgb(c, a)).collect();
    let colors: Vec<&AnyObject> = colors.iter().map(|c| c.as_ref()).collect();
    let locations: Vec<_> = stops.iter().map(|&(_, _, l)| NSNumber::new_f64(l)).collect();
    // SAFETY: `colors` holds only `CGColor`s, as `CAGradientLayer` requires.
    unsafe { layer.setColors(Some(&NSArray::from_slice(&colors))) };
    layer.setLocations(Some(&NSArray::from_retained_slice(&locations)));
}

/// Draw `layer` and everything in it at `scale` pixels to the point (a layer made outside a view draws at one).
fn sharpen(layer: &CALayer, scale: f64) {
    layer.setContentsScale(scale);
    // SAFETY: read on the main thread, while the layers are being set up and nothing else changes them.
    if let Some(subs) = unsafe { layer.sublayers() } {
        for sub in subs.iter() {
            sharpen(&sub, scale);
        }
    }
}

fn rect(x: f64, y: f64, w: f64, h: f64) -> CGRect {
    CGRect::new(CGPoint::new(x, y), CGSize::new(w, h))
}

/// A layer `w`×`h` centred on `(x, y)` of its parent.
fn place(layer: &CALayer, x: f64, y: f64, w: f64, h: f64) {
    layer.setBounds(rect(0.0, 0.0, w, h));
    layer.setPosition(CGPoint::new(x, y));
}

fn round(layer: &CALayer, r: f64) {
    layer.setCornerRadius(r);
    // SAFETY: a system constant.
    layer.setCornerCurve(unsafe { kCACornerCurveContinuous });
}

/// Translate after the matrix `[xx, xy, yx, yy]` (y down, as the stage is).
fn transform(tx: f64, ty: f64, [xx, xy, yx, yy]: [f64; 4]) -> CATransform3D {
    CATransform3D {
        m11: xx,
        m12: yx,
        m13: 0.0,
        m14: 0.0,
        m21: xy,
        m22: yy,
        m23: 0.0,
        m24: 0.0,
        m31: 0.0,
        m32: 0.0,
        m33: 1.0,
        m34: 0.0,
        m41: tx,
        m42: ty,
        m43: 0.0,
        m44: 1.0,
    }
}

fn part_transform(p: &Part, u: f64) -> CATransform3D {
    let (s, c) = p.rot.to_radians().sin_cos();
    transform(p.dx * u, p.dy * u, [c * p.sx, -s * p.sy, s * p.sx, c * p.sy])
}

/// A round light: a radial gradient `w`×`h`, centred on `(x, y)`.
fn radial(x: f64, y: f64, w: f64, h: f64, stops: &[([u8; 3], f64, f64)]) -> Retained<CAGradientLayer> {
    let g = CAGradientLayer::new();
    // SAFETY: a system constant.
    g.setType(unsafe { kCAGradientLayerRadial });
    place(&g, x, y, w, h);
    g.setStartPoint(CGPoint::new(0.5, 0.5));
    g.setEndPoint(CGPoint::new(1.0, 1.0));
    paint(&g, stops);
    g.setOpacity(0.0);
    g
}

/// A keyframe animation on `key` over `values`, starting `begin` seconds on Core Animation's clock.
fn keyframes(layer: &CALayer, key: &str, name: &str, values: Vec<Retained<AnyObject>>, begin: f64, seconds: f64, fill_back: bool) {
    let anim = CAKeyframeAnimation::animationWithKeyPath(Some(&NSString::from_str(key)));
    let values: Vec<&AnyObject> = values.iter().map(|v| &**v).collect();
    // SAFETY: each value is the kind the key path animates (an NSValue or an NSNumber).
    unsafe { anim.setValues(Some(&NSArray::from_slice(&values))) };
    anim.setBeginTime(begin);
    anim.setDuration(seconds.max(0.001));
    // SAFETY: system constants.
    anim.setFillMode(unsafe { if fill_back { kCAFillModeBoth } else { kCAFillModeForwards } });
    anim.setRemovedOnCompletion(false);
    layer.addAnimation_forKey(&anim, Some(&NSString::from_str(name)));
}

fn number(v: f64) -> Retained<AnyObject> {
    Retained::into_super(Retained::into_super(Retained::into_super(NSNumber::new_f64(v))))
}

fn value_transform(t: CATransform3D) -> Retained<AnyObject> {
    // SAFETY: a plain value.
    Retained::into_super(Retained::into_super(unsafe { NSValue::valueWithCATransform3D(t) }))
}

fn value_rect(r: CGRect) -> Retained<AnyObject> {
    // SAFETY: a plain value.
    Retained::into_super(Retained::into_super(unsafe { NSValue::valueWithRect(r) }))
}

fn value_point(p: CGPoint) -> Retained<AnyObject> {
    // SAFETY: a plain value.
    Retained::into_super(Retained::into_super(unsafe { NSValue::valueWithPoint(p) }))
}

impl Layers {
    fn build(plan: &Plan) -> Layers {
        let u = plan.unit();
        let (ox, oy) = (plan.screen.x, plan.screen.y);
        let stage = CALayer::new();
        stage.setGeometryFlipped(true);
        place(&stage, plan.screen.w / 2.0, plan.screen.h / 2.0, plan.screen.w, plan.screen.h);

        // The light along the Dock's edge and the ring that leaves it, both centred on the edge, level with Mini's tile.
        let at = plan_mod::source(plan);
        let (gx, gy) = (at.0 - ox, at.1 - oy);
        let (along, up) = plan_mod::GLOW_OF_SCREEN;
        let (gw, gh) = match plan.edge {
            Edge::Bottom => (along * plan.screen.w, up * plan.screen.h),
            Edge::Left | Edge::Right => (up * plan.screen.w, along * plan.screen.h),
        };
        let glow = radial(gx, gy, gw, gh, &plan_mod::GLOW_STOPS);
        stage.addSublayer(&glow);
        let rr = 2.0 * plan_mod::ring_radius(plan);
        let ring = radial(gx, gy, rr, rr, &plan_mod::RING_STOPS);
        stage.addSublayer(&ring);
        let mr = 2.0 * plan_mod::mote_radius(plan) * plan_mod::MOTE_BOX;
        let motes = (0..plan_mod::MOTES)
            .map(|_| {
                let mote = radial(0.0, 0.0, mr, mr, &plan_mod::MOTE_STOPS);
                stage.addSublayer(&mote);
                mote
            })
            .collect();

        // The warm glass: its wash and light cover the screen, so they are there wherever the glass is; the wash is
        // lightest where the flower lands and reaches about as far as the window.
        let sheet = CALayer::new();
        sheet.setMasksToBounds(true);
        round(&sheet, plan_mod::MARK_CENTRE.2 * u);
        sheet.setOpacity(0.0);
        sheet.setBorderWidth(1.0);
        sheet.setBorderColor(Some(&rgb([255, 255, 255], 0.45)));
        let (sw, sh) = (plan.screen.w, plan.screen.h);
        let w = plan.window;
        let wash = CAGradientLayer::new();
        // SAFETY: a system constant.
        wash.setType(unsafe { kCAGradientLayerRadial });
        wash.setFrame(rect(0.0, 0.0, sw, sh));
        let (lx, ly) = ((plan.land.0 - ox) / sw, (plan.land.1 - oy) / sh);
        wash.setStartPoint(CGPoint::new(lx, ly));
        wash.setEndPoint(CGPoint::new(lx + 0.9 * w.w / sw, ly + 0.9 * w.h / sh));
        paint(&wash, &[(shade(plan.warm, 0.35), 1.0, 0.0), (plan.warm, 1.0, 0.45), (shade(plan.warm, -0.08), 1.0, 1.0)]);
        sheet.addSublayer(&wash);
        let light = CALayer::new();
        light.setFrame(rect(0.0, 0.0, sw, sh));
        light.setBackgroundColor(Some(&rgb([255, 249, 240], 1.0)));
        light.setOpacity(0.0);
        sheet.addSublayer(&light);

        // The flower, in its 64-unit box, centred on the landing.
        let hold = CALayer::new();
        place(&hold, plan.land.0 - ox, plan.land.1 - oy, plan.size, plan.size);
        let hr = plan.size * plan_mod::HALO_OF_FLOWER;
        let halo = radial(plan.size / 2.0, plan.size / 2.0, hr, hr, &plan_mod::HALO_STOPS);
        hold.addSublayer(&halo);
        let body = CALayer::new();
        place(&body, plan.size / 2.0, plan.size / 2.0, plan.size, plan.size);
        hold.addSublayer(&body);
        stage.addSublayer(&hold);
        // The glass is in front of the flower: it opens from its centre, over it.
        stage.addSublayer(&sheet);

        // The mark itself (assets/brand/mini/icon.svg), drawn from its own numbers: six opaque petals, each with its
        // gradient from the light tip to the warm centre, then the flat warm centre and the two eyes. Round, not the
        // continuous corner (a circle is a circle). The bundle's Dock icon is the glass one, whose layers each carry a
        // thin lit edge; a bare binary's Dock icon is the flat drawing, and so is its flower.
        let glass = plan.look == Look::Glass;
        let edge = |layer: &CALayer| {
            if glass {
                layer.setBorderWidth(0.4 * u);
                layer.setBorderColor(Some(&rgb([255, 255, 255], 0.38)));
            }
        };
        // A round part `r` units across its half, in a box of its own with what it lays on the parts under it.
        let part = |x: f64, y: f64, r: f64, round: &CAGradientLayer| {
            let b = CALayer::new();
            place(&b, x * u, y * u, 2.0 * r * u, 2.0 * r * u);
            let wide = 2.0 * r * u * plan_mod::SHADE_BOX;
            let shade = radial(r * u, r * u, wide, wide, &plan_mod::SHADE_STOPS);
            shade.setOpacity(1.0);
            b.addSublayer(&shade);
            place(round, r * u, r * u, 2.0 * r * u, 2.0 * r * u);
            round.setCornerRadius(r * u);
            round.setMasksToBounds(true);
            edge(round);
            b.addSublayer(round);
            body.addSublayer(&b);
            b
        };
        let r = plan_mod::MARK_PETAL_R;
        let petals = plan_mod::MARK_PETALS
            .iter()
            .map(|m| {
                let p = CAGradientLayer::new();
                // The gradient's ends, on the petal's own 0..1 square (the stage is flipped, so y runs down as in the SVG).
                let at = |q: (f64, f64)| CGPoint::new((q.0 - (m.centre.0 - r)) / (2.0 * r), (q.1 - (m.centre.1 - r)) / (2.0 * r));
                p.setStartPoint(at(m.from));
                p.setEndPoint(at(m.to));
                paint(&p, &[(plan_mod::MARK_LIGHT, 1.0, 0.0), (plan_mod::MARK_WARM, 1.0, 1.0)]);
                part(m.centre.0, m.centre.1, r, &p)
            })
            .collect();

        let (cx, cy, cr) = plan_mod::MARK_CENTRE;
        let disc = CAGradientLayer::new();
        paint(&disc, &[(plan_mod::MARK_WARM, 1.0, 0.0), (plan_mod::MARK_WARM, 1.0, 1.0)]);
        let light_in = radial(cr * u, cr * u, 2.0 * cr * u, 2.0 * cr * u, &plan_mod::ROUND_STOPS);
        light_in.setOpacity(1.0);
        disc.addSublayer(&light_in);
        let core = part(cx, cy, cr, &disc);

        // The eyes' box: 20 by 8 units around their middle (32, 31).
        let (ex, ey) = ((plan_mod::MARK_EYES[0].0 + plan_mod::MARK_EYES[1].0) / 2.0, plan_mod::MARK_EYES[0].1);
        let er = plan_mod::MARK_EYE_R;
        let eyes = CALayer::new();
        let ew = plan_mod::MARK_EYES[1].0 - plan_mod::MARK_EYES[0].0 + 2.0 * er;
        place(&eyes, ex * u, ey * u, ew * u, 2.0 * er * u);
        for &(x, _) in &plan_mod::MARK_EYES {
            let eye = CALayer::new();
            place(&eye, (x - ex + ew / 2.0) * u, er * u, 2.0 * er * u, 2.0 * er * u);
            eye.setCornerRadius(er * u);
            eye.setBackgroundColor(Some(&rgb(plan_mod::MARK_INK, 1.0)));
            eyes.addSublayer(&eye);
        }
        body.addSublayer(&eyes);

        Layers { soft: None, stage, sheet, light, glow, ring, motes, hold, halo, body, petals, core, eyes }
    }

    /// Hand frames `from`..`to` (ms of the story) to Core Animation, starting at `begin` on its clock.
    fn animate(&self, plan: &Plan, from: f64, to: f64, begin: f64, tag: &str, fill_back: bool) {
        let u = plan.unit();
        let (ox, oy) = (plan.screen.x, plan.screen.y);
        let frames: Vec<Frame> = plan_mod::frames(plan, from, to, 1000.0 / FPS).into_iter().map(|(_, f)| f).collect();
        let seconds = (to - from) / 1000.0;
        let run = |layer: &CALayer, key: &str, values: Vec<Retained<AnyObject>>| keyframes(layer, key, &format!("{tag}.{key}"), values, begin, seconds, fill_back);
        let each = |f: &dyn Fn(&Frame) -> Retained<AnyObject>| frames.iter().map(f).collect::<Vec<_>>();

        run(&self.body, "transform", each(&|f| value_transform(transform(f.x, f.y, f.matrix()))));
        for (i, petal) in self.petals.iter().enumerate() {
            run(petal, "transform", each(&|f| value_transform(part_transform(&f.petals[i], u))));
            run(petal, "opacity", each(&|f| number(f.petals[i].opacity)));
        }
        run(&self.core, "transform", each(&|f| value_transform(part_transform(&f.core, u))));
        run(&self.core, "opacity", each(&|f| number(f.core.opacity)));
        run(&self.eyes, "transform", each(&|f| value_transform(part_transform(&f.eyes, u))));
        run(&self.eyes, "opacity", each(&|f| number(f.eyes.opacity)));
        run(&self.body, "opacity", each(&|f| number(f.opacity)));
        run(&self.halo, "position", each(&|f| value_point(CGPoint::new(plan.size / 2.0 + f.x, plan.size / 2.0 + f.y))));
        if let Some(soft) = &self.soft {
            run(soft, "opacity", each(&|f| number(f.soft * SOFT)));
        }
        for (layer, light) in [(&self.glow, (|f| f.glow) as fn(&Frame) -> Light), (&self.ring, |f| f.ring), (&self.halo, |f| f.halo)] {
            run(layer, "transform.scale", each(&|f| number(light(f).scale)));
            run(layer, "opacity", each(&|f| number(light(f).opacity)));
        }
        let few: Vec<Frame> = plan_mod::frames(plan, from, to, 1000.0 / FPS_MOTES).into_iter().map(|(_, f)| f).collect();
        let some = |f: &dyn Fn(&Frame) -> Retained<AnyObject>| few.iter().map(f).collect::<Vec<_>>();
        for (i, mote) in self.motes.iter().enumerate() {
            run(mote, "position", some(&|f| value_point(CGPoint::new(f.motes[i].x - ox, f.motes[i].y - oy))));
            run(mote, "transform.scale", some(&|f| number(f.motes[i].scale)));
            run(mote, "opacity", some(&|f| number(f.motes[i].opacity)));
        }
        // The sheet's bounds start where it is on the screen, so what is inside it stays put.
        let local = |r: &Rect| rect(r.x - ox, r.y - oy, r.w, r.h);
        let centre = |r: &Rect| CGPoint::new(r.x - ox + r.w / 2.0, r.y - oy + r.h / 2.0);
        run(&self.sheet, "bounds", each(&|f| value_rect(local(&f.sheet.rect))));
        run(&self.sheet, "position", each(&|f| value_point(centre(&f.sheet.rect))));
        run(&self.sheet, "cornerRadius", each(&|f| number(f.sheet.radius)));
        run(&self.sheet, "opacity", each(&|f| number(f.sheet.opacity)));
        run(&self.light, "opacity", each(&|f| number(f.sheet.light)));
    }

    /// The flower breathes while Mini finishes loading.
    fn breathe(&self, begin: f64) {
        let anim = CABasicAnimation::animationWithKeyPath(Some(ns_string!("transform.scale")));
        // SAFETY: numbers, as the key path animates.
        unsafe {
            anim.setFromValue(Some(&NSNumber::new_f64(1.0)));
            anim.setToValue(Some(&NSNumber::new_f64(1.015)));
        }
        anim.setBeginTime(begin);
        anim.setDuration(0.6);
        anim.setAutoreverses(true);
        anim.setRepeatCount(f32::INFINITY);
        // SAFETY: a system constant.
        anim.setTimingFunction(Some(&CAMediaTimingFunction::functionWithName(unsafe { kCAMediaTimingFunctionEaseInEaseOut })));
        self.hold.addAnimation_forKey(&anim, Some(ns_string!("breath")));
    }
}

/// Fade the whole stage, and the soft desktop from as soft as it is, now (a key or a click ended the opening).
fn fade(layer: &CALayer, from: f64) {
    let anim = CABasicAnimation::animationWithKeyPath(Some(ns_string!("opacity")));
    // SAFETY: numbers, as the key path animates.
    unsafe {
        anim.setFromValue(Some(&NSNumber::new_f64(from)));
        anim.setToValue(Some(&NSNumber::new_f64(0.0)));
    }
    anim.setDuration(plan_mod::SKIP_FADE.as_secs_f64());
    layer.setOpacity(0.0);
    layer.addAnimation_forKey(&anim, Some(ns_string!("skip")));
}

/// The screens, top-left origin, with the one holding the menu bar first (Cocoa's order).
fn screens(mtm: MainThreadMarker) -> Vec<Screen> {
    let all = NSScreen::screens(mtm).to_vec();
    let Some(primary) = all.first().map(|s| s.frame()) else { return Vec::new() };
    let top = primary.origin.y + primary.size.height;
    let flip = |r: NSRect| Rect { x: r.origin.x, y: top - (r.origin.y + r.size.height), w: r.size.width, h: r.size.height };
    all.iter().map(|s| Screen { frame: flip(s.frame()), visible: flip(s.visibleFrame()) }).collect()
}

/// The pointer's place, top-left origin.
fn pointer(mtm: MainThreadMarker) -> (f64, f64) {
    let top = NSScreen::screens(mtm).to_vec().first().map(|s| s.frame()).map_or(0.0, |f| f.origin.y + f.size.height);
    let at = NSEvent::mouseLocation();
    (at.x, top - at.y)
}

/// The Dock's own settings, read the way `defaults read com.apple.dock` does.
fn dock_prefs() -> DockPrefs {
    let Some(d) = NSUserDefaults::standardUserDefaults().persistentDomainForName(ns_string!("com.apple.dock")) else { return DockPrefs::default() };
    let get = |k: &str| d.objectForKey(&NSString::from_str(k));
    let text = |k: &str| get(k).and_then(|v| v.downcast_ref::<NSString>().map(|s| s.to_string()));
    let num = |k: &str| get(k).and_then(|v| v.downcast_ref::<NSNumber>().map(|n| n.doubleValue()));
    let ids = |k: &str| -> Vec<String> {
        let Some(list) = get(k) else { return Vec::new() };
        let Some(list) = list.downcast_ref::<NSArray>() else { return Vec::new() };
        list.to_vec()
            .iter()
            .filter_map(|item| {
                let item = item.downcast_ref::<objc2_foundation::NSDictionary>()?;
                let data = item.objectForKey(ns_string!("tile-data"))?;
                let data = data.downcast_ref::<objc2_foundation::NSDictionary>()?;
                let id = data.objectForKey(ns_string!("bundle-identifier"))?;
                id.downcast_ref::<NSString>().map(|s| s.to_string())
            })
            .collect()
    };
    let others = get("persistent-others").and_then(|v| v.downcast_ref::<NSArray>().map(|a| a.count())).unwrap_or(0);
    DockPrefs {
        edge: Some(Edge::parse(text("orientation").as_deref())),
        tile: num("tilesize"),
        autohide: num("autohide").is_some_and(|v| v != 0.0),
        pinned: ids("persistent-apps"),
        others,
        show_recents: num("show-recents").is_none_or(|v| v != 0.0),
        recents: ids("recent-apps"),
    }
}

/// The other running apps with a Dock icon.
fn running_apps() -> Vec<String> {
    let own = std::process::id() as i32;
    NSWorkspace::sharedWorkspace()
        .runningApplications()
        .to_vec()
        .into_iter()
        .filter(|a| {
            // SAFETY: `processIdentifier` is a plain property that returns a process id.
            let pid: i32 = unsafe { objc2::msg_send![&**a, processIdentifier] };
            a.activationPolicy() == NSApplicationActivationPolicy::Regular && pid != own
        })
        .filter_map(|a| a.bundleIdentifier().map(|b| b.to_string()))
        .collect()
}

/// Mini's Dock tile on `screens`: read from the Dock when Mini may ask it, else worked out from its settings.
fn dock_tile(screens: &[Screen]) -> Option<(Rect, Edge)> {
    let prefs = dock_prefs();
    let edge = prefs.edge.unwrap_or(Edge::Bottom);
    if let Some((x, y, w, h)) = crate::desktop_mac::own_dock_tile() {
        return Some((Rect { x, y, w, h }, edge));
    }
    let tile = prefs.tile.unwrap_or(plan_mod::DEFAULT_TILE);
    // The Dock is on the screen it takes room from; one that hides itself is taken to be on the main screen.
    let on = screens.iter().find(|s| s.inset(edge) >= tile * 0.5).or(screens.first())?;
    let own = NSBundle::mainBundle().bundleIdentifier().map(|b| b.to_string());
    let slot = plan_mod::slot(&prefs, own.as_deref(), &running_apps());
    Some((plan_mod::tile_rect(on, edge, tile, &slot), edge))
}

/// The system's blur of what is on the screen, over all of it, unseen until its layer is faded in. None where it would be
/// a solid sheet (Reduce transparency), or costs too much (Low Power Mode): the desktop then stays sharp.
fn soften(mtm: MainThreadMarker, plan: &Plan) -> Option<Retained<NSVisualEffectView>> {
    if NSWorkspace::sharedWorkspace().accessibilityDisplayShouldReduceTransparency() || crate::engine_warmup::low_power_mode() {
        return None;
    }
    let all = NSRect::new(objc2_foundation::NSPoint::new(0.0, 0.0), objc2_foundation::NSSize::new(plan.screen.w, plan.screen.h));
    let view = NSVisualEffectView::initWithFrame(NSVisualEffectView::alloc(mtm), all);
    // The clearest of the system's materials, and always its dark look: the light needs something to be light against,
    // and the light look would be a white sheet.
    view.setMaterial(NSVisualEffectMaterial::FullScreenUI);
    view.setBlendingMode(NSVisualEffectBlendingMode::BehindWindow);
    view.setState(NSVisualEffectState::Active);
    // SAFETY: a system constant.
    view.setAppearance(NSAppearance::appearanceNamed(unsafe { NSAppearanceNameDarkAqua }).as_deref());
    view.setWantsLayer(true);
    view.setAlphaValue(0.0);
    Some(view)
}

impl Overlay {
    /// Starts the opening for `window` (built, not yet shown) when this start flies from the Dock; None otherwise, and
    /// the page plays its own opening in the window.
    pub(crate) fn begin(profile: &Path, window: &Window) -> Option<Overlay> {
        // In full once: the first start since this is how it goes.
        let full = !plan_mod::seen(profile);
        let o = Self::begin_with(Pref::load(profile), window, full)?;
        if full {
            plan_mod::mark_seen(profile);
        }
        Some(o)
    }

    /// Plays the opening in full over a window that is already open (Labs, when the switch is turned on): the window is
    /// hidden, the flower comes from the Dock as at a start, and the window comes back under the warm glass. None when it
    /// cannot (the window is left as it is, and the page plays its own).
    pub(crate) fn replay(profile: &Path, pref: Pref, window: &Window) -> Option<Overlay> {
        let mut o = Self::begin_with(pref, window, true)?;
        plan_mod::mark_seen(profile);
        window.set_visible(false);
        // The page is already drawn.
        o.painted(Instant::now());
        Some(o)
    }

    fn begin_with(pref: Pref, window: &Window, full: bool) -> Option<Overlay> {
        let mtm = MainThreadMarker::new()?;
        if !pref.flies(NSWorkspace::sharedWorkspace().accessibilityDisplayShouldReduceMotion()) {
            return None;
        }
        autoreleasepool(|_| {
            let sf = window.scale_factor();
            let at = window.outer_position().ok()?.to_logical::<f64>(sf);
            let size = window.outer_size().to_logical::<f64>(sf);
            let win = Rect { x: at.x, y: at.y, w: size.width, h: size.height };
            let all = screens(mtm);
            let screen = *all.iter().find(|s| s.contains(win.x + win.w / 2.0, win.y + win.h / 2.0))?;
            let (from, edge) = dock_tile(&all)?;
            let mut plan = plan_mod::plan(&screen, win, from, edge, pref.warm)?;
            plan.full = full;
            plan.pointer = Some(pointer(mtm));
            plan.look = if crate::icon::macos_bundled() { Look::Glass } else { Look::Flat };
            Some(Self::show(mtm, plan))
        })
    }

    fn show(mtm: MainThreadMarker, plan: Plan) -> Overlay {
        let all = NSScreen::screens(mtm).to_vec();
        let top = all.first().map(|s| s.frame().origin.y + s.frame().size.height).unwrap_or(plan.screen.h);
        let frame = NSRect::new(
            objc2_foundation::NSPoint::new(plan.screen.x, top - (plan.screen.y + plan.screen.h)),
            objc2_foundation::NSSize::new(plan.screen.w, plan.screen.h),
        );
        // SAFETY: a borderless window made on the main thread; it is kept (not released on close) by `Overlay`.
        let window = unsafe {
            let w = NSWindow::initWithContentRect_styleMask_backing_defer(NSWindow::alloc(mtm), frame, NSWindowStyleMask::Borderless, NSBackingStoreType::Buffered, false);
            w.setReleasedWhenClosed(false);
            w
        };
        window.setOpaque(false);
        window.setBackgroundColor(Some(&NSColor::clearColor()));
        window.setHasShadow(false);
        window.setIgnoresMouseEvents(true);
        // Above the Dock and the menu bar, which the flower flies over.
        window.setLevel(objc2_app_kit::NSPopUpMenuWindowLevel);
        window.setCollectionBehavior(
            NSWindowCollectionBehavior::CanJoinAllSpaces
                | NSWindowCollectionBehavior::Stationary
                | NSWindowCollectionBehavior::IgnoresCycle
                | NSWindowCollectionBehavior::FullScreenAuxiliary,
        );
        let effect = soften(mtm, &plan);
        let mut layers = Layers::build(&plan);
        layers.soft = effect.as_ref().and_then(|e| e.layer());
        sharpen(&layers.stage, window.backingScaleFactor() * SHARP);
        if let Some(view) = window.contentView() {
            view.setWantsLayer(true);
            if let Some(effect) = &effect {
                view.addSubview(effect);
            }
            if let Some(root) = view.layer() {
                layers.stage.setZPosition(1.0);
                root.addSublayer(&layers.stage);
            }
        }
        CATransaction::begin();
        CATransaction::setDisableActions(true);
        let beats = plan.beats();
        let base = CACurrentMediaTime();
        layers.animate(&plan, 0.0, beats.ready, base, "s1", true);
        layers.breathe(base + beats.ready / 1000.0);
        CATransaction::commit();
        window.orderFrontRegardless();
        CATransaction::flush();
        // The flower has left the Dock icon: it shows its empty tile until the window is there.
        crate::icon::set_macos_dock_ghost(true);

        let skipped = Rc::new(Cell::new(false));
        let mut monitors = Vec::new();
        let on_event = {
            let (skipped, stage, soft) = (Rc::clone(&skipped), layers.stage.clone(), layers.soft.clone());
            move || {
                if !skipped.replace(true) {
                    fade(&stage, 1.0);
                    if let Some(soft) = &soft {
                        // SAFETY: read on the main thread, where event monitors run.
                        let now = unsafe { soft.presentationLayer() }.map_or(0.0, |p| p.opacity() as f64);
                        soft.removeAllAnimations();
                        fade(soft, now);
                    }
                }
            }
        };
        let global = {
            let on_event = on_event.clone();
            RcBlock::new(move |_e: NonNull<NSEvent>| on_event())
        };
        let local = RcBlock::new(move |e: NonNull<NSEvent>| -> *mut NSEvent {
            on_event();
            e.as_ptr()
        });
        let any_press = NSEventMask::LeftMouseDown | NSEventMask::RightMouseDown | NSEventMask::OtherMouseDown | NSEventMask::KeyDown;
        monitors.extend(NSEvent::addGlobalMonitorForEventsMatchingMask_handler(any_press, &global));
        // SAFETY: the handler hands every event back unchanged.
        monitors.extend(unsafe { NSEvent::addLocalMonitorForEventsMatchingMask_handler(any_press, &local) });

        let started_ms = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
        Overlay { window, layers, plan, base, flight: Flight::new(Instant::now(), beats), skipped, monitors, painted: false, started_ms, ghost: true }
    }

    /// The script that tells the main window's page this start's opening is the Dock's.
    pub(crate) fn page_script(&self) -> String {
        plan_mod::page_script(self.started_ms)
    }

    /// The page drew its first frame.
    pub(crate) fn painted(&mut self, now: Instant) {
        self.painted = true;
        self.flight.painted(now);
    }

    /// Whether the window's own reveal waits for the opening.
    pub(crate) fn holds_reveal(&self) -> bool {
        self.flight.holds_reveal()
    }

    pub(crate) fn deadline(&self) -> Option<Instant> {
        self.flight.deadline()
    }

    pub(crate) fn is_closed(&self) -> bool {
        self.flight.is_closed()
    }

    /// Takes the steps that are due. True when the window should show now.
    pub(crate) fn tick(&mut self, now: Instant) -> bool {
        let mut reveal = false;
        if self.skipped.get() && self.flight.skip(now) {
            // The fade has started in the handler; the window shows the normal way, at once if the page has drawn.
            reveal = self.painted;
            self.unghost();
        }
        for step in self.flight.due(now) {
            match step {
                Step::Sheet { at_ms } => {
                    CATransaction::begin();
                    CATransaction::setDisableActions(true);
                    self.layers.hold.removeAnimationForKey(ns_string!("breath"));
                    let beats = self.plan.beats();
                    self.layers.animate(&self.plan, beats.ready, beats.ready + beats.end, self.base + at_ms / 1000.0, "s2", false);
                    CATransaction::commit();
                }
                Step::Reveal => {
                    reveal = true;
                    self.unghost();
                }
                Step::Close => self.close(),
            }
        }
        reveal
    }

    /// Mini's Dock icon gets its own icon back.
    fn unghost(&mut self) {
        if std::mem::replace(&mut self.ghost, false) {
            crate::icon::set_macos_dock_ghost(false);
        }
    }

    fn close(&mut self) {
        self.unghost();
        for m in self.monitors.drain(..) {
            // SAFETY: each is a monitor `NSEvent` handed out.
            unsafe { NSEvent::removeMonitor(&m) };
        }
        self.window.orderOut(None);
        self.window.close();
    }
}

impl Drop for Overlay {
    fn drop(&mut self) {
        if !self.monitors.is_empty() || self.ghost {
            self.close();
        }
    }
}
