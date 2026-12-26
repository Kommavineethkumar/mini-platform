//! Icons drawn as bare outlines, put on a coloured tile (docs/design/builder-app-icons.md).
//!
//! `docs/CONTRACT.md` lets a package's `icon.svg` be a stroke icon in `currentColor`. Mini shows an app's icon as an image, and an
//! image has no text colour to follow: such an icon is always black, looks like one of Mini's own buttons beside the coloured icons
//! of Mini's apps, and cannot be seen in dark mode. Every app made in Builder had one. So the host serves it in white on a tile in a
//! colour of the app's own: everything that shows an app (the sidebar, All apps, search, widgets, the Agent, a phone) reads the
//! same address, and apps installed before Builder drew the tile itself (`apps/builder/src/core/appIcon.ts`) are covered too.
//! An icon with any colour of its own, or anything this cannot read as a plain drawing, is served exactly as it came.

/// Colours white reads on at 4.5:1 or better: Builder's accents, in its order (`ACCENTS` in `apps/builder/src/core/look.ts`).
const TILES: [(&str, &str, &str); 8] = [
    // The colour, then the top and the bottom of the tile: 16% towards white and 8% towards black, as `faceSvg` shades it.
    ("#6d5efc", "#8478fc", "#6456e8"),
    ("#2563eb", "#487cee", "#225bd8"),
    ("#0d7c74", "#34918a", "#0c726b"),
    ("#25803d", "#48945c", "#227638"),
    ("#b45309", "#c06f30", "#a64c08"),
    ("#d0402b", "#d85f4d", "#bf3b28"),
    ("#c42d72", "#cd4f89", "#b42969"),
    ("#3f3f46", "#5e5e64", "#3a3a40"),
];

/// FNV-1a, 32 bits, stirred so that every bit counts, as Builder's `hashOf`: the same colour for the same app each time.
fn hash_of(text: &str) -> u32 {
    let h: u32 = text.bytes().fold(0x811c_9dc5, |h, b| (h ^ u32::from(b)).wrapping_mul(0x0100_0193));
    let h = (h ^ (h >> 16)).wrapping_mul(0x045d_9f3b);
    h ^ (h >> 16)
}

/// The value of `name` in an opening tag's attributes.
fn attr<'a>(tag: &'a str, name: &str) -> Option<&'a str> {
    let mut rest = tag;
    while let Some(at) = rest.find(name) {
        let before = rest[..at].chars().next_back();
        let after = rest[at + name.len()..].trim_start();
        if before.is_some_and(char::is_whitespace) {
            if let Some(v) = after.strip_prefix('=') {
                let v = v.trim_start();
                let quote = v.chars().next().filter(|q| matches!(q, '"' | '\''))?;
                return v[1..].split(quote).next();
            }
        }
        rest = &rest[at + name.len()..];
    }
    None
}

/// `svg` in white on `app_id`'s tile when it is a bare outline icon; `None` when it is to be served as it is.
pub(crate) fn tiled(app_id: &str, svg: &str) -> Option<String> {
    let start = svg.find("<svg")?;
    let drawing = svg[start..].trim_end();
    let open_end = drawing.find('>')?;
    let (tag, inner) = drawing.split_at(open_end + 1);
    let inner = inner.strip_suffix("</svg>")?;
    // One drawing in the text's colour and no other: no paint, style, picture, script or link of its own.
    if !drawing.contains("currentColor") || inner.contains("<svg") || tag.ends_with("/>") {
        return None;
    }
    if ["style", "<image", "<use", "<script", "<text", "href", "url(", "<foreignObject", "<!", "<?"].iter().any(|s| drawing.contains(s)) {
        return None;
    }
    for name in ["fill", "stroke", "color", "stop-color"] {
        let mut rest = drawing;
        while let Some(at) = rest.find(&format!(" {name}=")) {
            rest = &rest[at + name.len() + 2..];
            let value = rest.get(1..)?.split(['"', '\'']).next()?.trim();
            if !matches!(value, "none" | "currentColor" | "currentcolor" | "inherit" | "") {
                return None;
            }
        }
    }
    let number = |v: Option<&str>| v.and_then(|v| v.trim().trim_end_matches("px").parse::<f32>().ok()).filter(|n| n.is_finite() && *n > 0.0);
    let view = match attr(tag, "viewBox") {
        Some(v) if v.split([' ', ',']).filter(|n| !n.is_empty()).filter_map(|n| n.parse::<f32>().ok()).count() == 4 => v.to_string(),
        Some(_) => return None,
        None => format!("0 0 {} {}", number(attr(tag, "width"))?, number(attr(tag, "height"))?),
    };
    // What the drawing's own tag says about its lines goes on with it; its size and place are the tile's to say.
    let mut kept = String::new();
    for name in ["fill", "fill-rule", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "stroke-miterlimit"] {
        if let Some(v) = attr(tag, name).filter(|v| !v.contains(['<', '&'])) {
            kept.push_str(&format!(" {name}=\"{v}\""));
        }
    }
    let (_, top, bottom) = TILES[hash_of(app_id) as usize % TILES.len()];
    Some(format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 64 64\"><defs><linearGradient id=\"mini-tile\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"><stop offset=\"0\" stop-color=\"{top}\"/><stop offset=\"1\" stop-color=\"{bottom}\"/></linearGradient></defs><rect x=\"5\" y=\"5\" width=\"54\" height=\"54\" rx=\"15\" fill=\"url(#mini-tile)\"/><svg x=\"14\" y=\"14\" width=\"36\" height=\"36\" viewBox=\"{view}\" color=\"#ffffff\"{kept}>{inner}</svg></svg>\n"
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    const OUTLINE: &str = "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\"><path d=\"M20 6 9 17l-5-5\"></path></svg>\n";

    #[test]
    fn an_outline_icon_goes_on_the_apps_own_tile_in_white() {
        let tile = tiled("com.acme.tally-1a2b3c", OUTLINE).unwrap();
        assert!(tile.contains("<path d=\"M20 6 9 17l-5-5\"></path>") && tile.contains("color=\"#ffffff\""));
        assert!(tile.contains("viewBox=\"0 0 24 24\"") && tile.contains("stroke=\"currentColor\"") && tile.contains("stroke-width=\"2\""));
        assert_eq!(tiled("com.acme.tally-1a2b3c", OUTLINE), Some(tile.clone()), "the same each time");
        let ids = ["a.one", "a.two", "a.three", "a.four", "a.five", "a.six"];
        assert!(ids.iter().filter_map(|id| tiled(id, OUTLINE)).collect::<std::collections::HashSet<_>>().len() > 2, "apps differ");
        // Serving it again changes nothing: a tile has colours of its own.
        assert_eq!(tiled("com.acme.tally-1a2b3c", &tile), None);
    }

    #[test]
    fn the_colour_is_the_one_builder_gives_the_same_name() {
        // apps/builder/test/appIcon.test.ts has the same pairs.
        for (id, colour) in [("com.acme.tally-1a2b3c", "#0d7c74"), ("com.acme.studioinvoices-9f8e7d", "#0d7c74")] {
            assert_eq!(TILES[hash_of(id) as usize % TILES.len()].0, colour);
        }
    }

    #[test]
    fn a_size_stands_in_for_a_missing_view_box() {
        let sized = "<?xml version=\"1.0\"?>\n<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"16px\" height='16' stroke='currentColor'><path d=\"M1 1h14\"/></svg>";
        assert!(tiled("a.b", sized).unwrap().contains("viewBox=\"0 0 16 16\""));
        assert_eq!(tiled("a.b", "<svg stroke=\"currentColor\"><path d=\"M1 1h14\"/></svg>"), None);
    }

    #[test]
    fn an_icon_with_colours_or_anything_unusual_is_served_as_it_came() {
        let with = |inner: &str| format!("<svg viewBox=\"0 0 24 24\" stroke=\"currentColor\">{inner}</svg>");
        for svg in [
            "<svg viewBox=\"0 0 24 24\"><path fill=\"#f00\" d=\"M0 0\"/></svg>".to_string(),
            with("<path fill=\"#ff0000\" d=\"M0 0\"/>"),
            with("<path fill='red' d=\"M0 0\"/>"),
            with("<path style=\"fill:red\" d=\"M0 0\"/>"),
            with("<rect fill=\"url(#g)\"/>"),
            with("<image href=\"data:image/png;base64,AA\"/>"),
            with("<text>A</text>"),
            with("<svg></svg>"),
            with("<script>1</script>"),
            "<svg viewBox=\"0 0 24\" stroke=\"currentColor\"><path/></svg>".to_string(),
            "<svg viewBox=\"0 0 24 24\" stroke=\"currentColor\"/>".to_string(),
            "not an svg currentColor".to_string(),
            String::new(),
        ] {
            assert_eq!(tiled("a.b", &svg), None, "{svg}");
        }
    }
}
