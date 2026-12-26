//! Mini's own app icons, as the sidebar draws them, served to apps too: an app that shows another app (Dashboard, Remote, the
//! Agent) asks for `/api/v1/apps/{id}/icon` and gets the picture the person knows. `?pack=classic` asks for the app's own icon,
//! for a person who chose Classic icons in Settings. An app the pack has no file for keeps its own.

#[path = "icon_pack_list.rs"]
mod list;

/// The pack's icon for a Mini app, as SVG text.
pub fn icon(app_id: &str) -> Option<&'static str> {
    list::ICONS.binary_search_by_key(&app_id, |(id, _)| id).ok().map(|i| list::ICONS[i].1)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_listed_icon_is_found_and_no_other() {
        assert!(list::ICONS.windows(2).all(|w| w[0].0 < w[1].0), "sorted, so a search by halves finds each one");
        for (id, svg) in list::ICONS {
            assert_eq!(icon(id), Some(*svg));
            assert!(svg.contains("<svg"), "{id}");
        }
        assert!(icon("dev.mini.bills").is_some());
        assert!(icon("dev.example.other").is_none());
    }
}
