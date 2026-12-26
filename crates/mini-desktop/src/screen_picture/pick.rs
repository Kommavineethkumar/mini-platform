//! The parts of choosing a picture on Windows that are only sums: pixels, the rectangle the person draws, the window they point at.
//! Kept apart from the Win32 calls (`win.rs`) so they are tested on every computer.

/// A rectangle in the screens' own pixels: `(left, top, right, bottom)`. A screen left of the main one has negative places.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Rect {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

impl Rect {
    pub fn new(left: i32, top: i32, right: i32, bottom: i32) -> Rect {
        Rect { left, top, right, bottom }
    }
    pub fn width(&self) -> i32 {
        self.right - self.left
    }
    pub fn height(&self) -> i32 {
        self.bottom - self.top
    }
    pub fn has(&self, (x, y): (i32, i32)) -> bool {
        x >= self.left && x < self.right && y >= self.top && y < self.bottom
    }
    /// The part both share, or none.
    pub fn within(&self, other: &Rect) -> Option<Rect> {
        let r = Rect::new(self.left.max(other.left), self.top.max(other.top), self.right.min(other.right), self.bottom.min(other.bottom));
        (r.width() > 0 && r.height() > 0).then_some(r)
    }
}

/// A press that moved less than this drew nothing: the person clicked, and may try again.
pub const LEAST: i32 = 6;

/// The rectangle drawn from one corner to the other, in any direction. Both corners are in it.
pub fn drawn(from: (i32, i32), to: (i32, i32), all: &Rect) -> Option<Rect> {
    Rect::new(from.0.min(to.0), from.1.min(to.1), from.0.max(to.0) + 1, from.1.max(to.1) + 1).within(all).filter(|r| r.width() >= LEAST && r.height() >= LEAST)
}

/// The window under the pointer, from a list with the front one first, cut to what is on screen.
pub fn window_at(windows: &[Rect], at: (i32, i32), all: &Rect) -> Option<Rect> {
    windows.iter().find(|w| w.has(at)).and_then(|w| w.within(all))
}

/// One screen as Windows tells it: where it is in pixels, and how much its content is enlarged (1.5 at 150%).
pub type Monitor = (Rect, f64);

/// The screen that `points` names. Mini counts screens in points, each one's own pixels divided by its own scale.
pub fn monitor_for(monitors: &[Monitor], points: super::Screen) -> Option<Rect> {
    let off = |&(r, scale): &Monitor| {
        let s = if scale > 0.0 { scale } else { 1.0 };
        let (x, y, w, h) = points;
        (f64::from(r.left) / s - x).abs() + (f64::from(r.top) / s - y).abs() + (f64::from(r.width()) / s - w).abs() + (f64::from(r.height()) / s - h).abs()
    };
    monitors.iter().min_by(|a, b| off(a).total_cmp(&off(b))).map(|m| m.0)
}

/// Pixels as Windows hands them over: blue, green, red and a byte that means nothing, rows from the top.
pub struct Pixels {
    /// Where the first pixel is on the screens.
    pub at: Rect,
    pub bgrx: Vec<u8>,
}

impl Pixels {
    /// A PNG of `part`, which text on a screen survives and a JPEG would smear.
    pub fn png(&self, part: &Rect) -> Option<Vec<u8>> {
        let part = part.within(&self.at)?;
        let stride = self.at.width() as usize * 4;
        if self.bgrx.len() != stride * self.at.height() as usize {
            return None;
        }
        let (skip, wide) = ((part.left - self.at.left) as usize * 4, part.width() as usize * 4);
        let mut rgb = Vec::with_capacity(part.width() as usize * part.height() as usize * 3);
        for y in (part.top - self.at.top) as usize..(part.bottom - self.at.top) as usize {
            let row = &self.bgrx[y * stride + skip..][..wide];
            rgb.extend(row.as_chunks::<4>().0.iter().flat_map(|p| [p[2], p[1], p[0]]));
        }
        let mut out = Vec::new();
        let mut png = png::Encoder::new(&mut out, part.width() as u32, part.height() as u32);
        png.set_color(png::ColorType::Rgb);
        png.set_depth(png::BitDepth::Eight);
        png.set_compression(png::Compression::Fast);
        let mut writer = png.write_header().ok()?;
        writer.write_image_data(&rgb).ok()?;
        writer.finish().ok()?;
        Some(out)
    }
}

/// The same pixels, darker: what is not chosen.
pub fn dimmed(bgrx: &[u8]) -> Vec<u8> {
    bgrx.iter().map(|&b| (u16::from(b) * 9 / 16) as u8).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    const ALL: Rect = Rect { left: -100, top: 0, right: 200, bottom: 100 };

    #[test]
    fn a_rectangle_is_drawn_in_any_direction_and_stays_on_the_screens() {
        let r = Some(Rect::new(10, 20, 41, 61));
        assert_eq!(drawn((10, 20), (40, 60), &ALL), r);
        assert_eq!(drawn((40, 60), (10, 20), &ALL), r);
        assert_eq!(drawn((40, 20), (10, 60), &ALL), r);
        assert_eq!(drawn((-90, 90), (-500, 500), &ALL), Some(Rect::new(-100, 90, -89, 100)));
        assert_eq!(drawn((10, 10), (12, 60), &ALL), None, "a click or a line is not a picture");
    }

    #[test]
    fn the_front_window_under_the_pointer_is_the_one() {
        let windows = [Rect::new(0, 0, 50, 50), Rect::new(-200, 0, 90, 90)];
        assert_eq!(window_at(&windows, (10, 10), &ALL), Some(windows[0]));
        assert_eq!(window_at(&windows, (60, 10), &ALL), Some(Rect::new(-100, 0, 90, 90)), "only what is on screen");
        assert_eq!(window_at(&windows, (50, 95), &ALL), None);
    }

    #[test]
    fn a_screen_is_found_by_its_points_at_its_own_scale() {
        let main = (Rect::new(0, 0, 3840, 2160), 2.0);
        let left = (Rect::new(-1920, 0, 0, 1080), 1.0);
        let monitors = [main, left];
        assert_eq!(monitor_for(&monitors, (0.0, 0.0, 1920.0, 1080.0)), Some(main.0));
        assert_eq!(monitor_for(&monitors, (-1920.0, 0.0, 1920.0, 1080.0)), Some(left.0));
        assert_eq!(monitor_for(&[], (0.0, 0.0, 1.0, 1.0)), None);
    }

    #[test]
    fn a_part_becomes_a_png_of_exactly_that_part() {
        let at = Rect::new(-2, 0, 2, 3);
        // Blue holds the column, green the row, red is 200.
        let bgrx: Vec<u8> = (0..3u8).flat_map(|y| (0..4u8).flat_map(move |x| [x, y, 200, 0])).collect();
        let png = Pixels { at, bgrx }.png(&Rect::new(-1, 1, 50, 50)).unwrap();
        let mut reader = png::Decoder::new(std::io::Cursor::new(png)).read_info().unwrap();
        let mut buf = vec![0; reader.output_buffer_size().unwrap()];
        let info = reader.next_frame(&mut buf).unwrap();
        assert_eq!((info.width, info.height), (3, 2));
        assert_eq!(&buf[..], [200, 1, 1, 200, 1, 2, 200, 1, 3, 200, 2, 1, 200, 2, 2, 200, 2, 3]);
        assert!(Pixels { at, bgrx: vec![0; 4] }.png(&at).is_none(), "too few pixels");
    }

    #[test]
    fn what_is_not_chosen_is_darker() {
        assert_eq!(dimmed(&[0, 160, 255]), [0, 90, 143]);
    }
}
