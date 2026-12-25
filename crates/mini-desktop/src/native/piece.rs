//! The window of a live piece (Labs: `labs.pieces`; docs/design/live-pieces.md): one working part of a web page in a small window above
//! the others. It is a pop-out window like any other (it holds a Browser view, answers for its pages and comes back after a restart);
//! this file is only what differs: no title bar of the system's, its size, and that it follows the height of the piece.
use super::auxiliary::work_areas;
use super::*;
use crate::registry::Registry;

/// The least a person may make it, in points: a bar and a line of the page.
pub(super) const MIN: (f64, f64) = (160.0, 56.0);
const MAX_OPEN: (f64, f64) = (960.0, 720.0);
/// The shell's bar above the piece (ui/shell/src/frame/PieceWindow.tsx `PIECE_BAR`).
const BAR: f64 = 24.0;

pub(super) fn is_piece(app_id: &str, view_id: &str) -> bool {
    app_id == mini_contract::app_ids::BROWSER && view_id == "pieces"
}

/// A page of the pieces in the main window's sidebar (ui/shell/src/state/pieces.ts `SIDE_PIECES_ITEM`).
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub(super) fn in_sidebar(registry: &Registry, id: &str) -> bool {
    registry.get(id).is_some_and(|e| e.view_instance == "pieces_side")
}

/// Where it opens: beside the window it came from (`usual`, the place of an ordinary pop-out), as large as the part was on its page;
/// one that comes back after a restart opens as it was.
pub(super) fn place(was: Option<WindowState>, usual: WindowState, params: Option<&Value>) -> WindowState {
    let side = |k: &str, or: f64| params.and_then(|p| p.get("piece")?.get("size")?.get(k)?.as_f64()).filter(|v| v.is_finite()).unwrap_or(or);
    let (w, h) = was.map_or_else(|| (side("w", 360.0), side("h", 80.0) + BAR), |s| (s.width, s.height));
    WindowState { width: w.clamp(MIN.0.max(240.0), MAX_OPEN.0).round(), height: h.clamp(MIN.1, MAX_OPEN.1).round(), maximized: false, fullscreen: false, ..usual }
}

/// The top left of a window that became `h` tall: it stays where it is, or moves up as far as it must to stay on its screen.
fn kept_in((x, y): (f64, f64), (w, h): (f64, f64), areas: &[MonitorRect]) -> (f64, f64) {
    let mid = x + w / 2.0;
    let on = areas.iter().find(|&&(ax, ay, aw, ah)| mid >= ax && mid < ax + aw && y >= ay && y < ay + ah);
    on.map_or((x, y), |&(_, ay, _, ah)| (x, y.min(ay + ah - h).max(ay)))
}

impl Native {
    /// The piece in window `id` is `h` tall now (shell CSS pixels, its bar included).
    pub fn fit_piece(&mut self, target: &EventLoopWindowTarget<UserEvent>, id: &str, h: f64) {
        let Some(ctx) = self.windows.get(id) else { return };
        if !matches!(&ctx.kind, WinKind::Pop(p) if is_piece(&p.app_id, &p.view_id)) {
            return;
        }
        let zoom = if ctx.viewport.zoom.is_finite() && ctx.viewport.zoom > 0.0 { ctx.viewport.zoom } else { 1.0 };
        let (window, scale) = (&ctx.window, ctx.window.scale_factor());
        let size = window.inner_size().to_logical::<f64>(scale);
        let h = (h * zoom).round().max(MIN.1);
        if (size.height - h).abs() < 1.0 {
            return;
        }
        let at = window.outer_position().ok().map(|p| p.to_logical::<f64>(scale));
        window.set_inner_size(LogicalSize::new(size.width, h));
        // Its top stays where the person put it, on every system.
        if let Some(at) = at {
            let (x, y) = kept_in((at.x, at.y), (size.width, h), &work_areas(target));
            window.set_outer_position(LogicalPosition::new(x, y));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const USUAL: WindowState = WindowState { width: 960.0, height: 680.0, x: Some(100.0), y: Some(60.0), maximized: true, fullscreen: false, environment: None };

    #[test]
    fn it_opens_as_large_as_the_part_was_and_comes_back_as_it_was_left() {
        let params = json!({ "piece": { "size": { "w": 584, "h": 52 } } });
        let s = place(None, USUAL, Some(&params));
        assert_eq!((s.width, s.height, s.x, s.maximized), (584.0, 76.0, Some(100.0), false));
        assert_eq!(place(None, USUAL, Some(&json!({ "piece": { "size": { "w": 5000, "h": 4 } } }))).width, 960.0);
        assert_eq!(place(None, USUAL, None).height, 104.0);
        let s = place(Some(WindowState { width: 300.0, height: 120.0, ..USUAL }), USUAL, Some(&params));
        assert_eq!((s.width, s.height), (300.0, 120.0));
    }

    #[test]
    fn it_grows_down_and_moves_up_only_near_the_end_of_its_screen() {
        let areas = [(0.0, 0.0, 1440.0, 900.0), (1440.0, 0.0, 1920.0, 1080.0)];
        assert_eq!(kept_in((100.0, 60.0), (584.0, 483.0), &areas), (100.0, 60.0));
        assert_eq!(kept_in((100.0, 800.0), (584.0, 483.0), &areas), (100.0, 417.0));
        assert_eq!(kept_in((1500.0, 800.0), (584.0, 483.0), &areas), (1500.0, 597.0));
        assert_eq!(kept_in((100.0, 800.0), (584.0, 2000.0), &areas), (100.0, 0.0));
    }

    #[test]
    fn only_the_browsers_view_of_pieces_is_one() {
        assert!(is_piece("dev.mini.browser", "pieces"));
        assert!(!is_piece("dev.mini.browser", "main"));
        assert!(!is_piece("com.example.app", "pieces"));
    }
}
