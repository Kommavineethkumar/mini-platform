//! The first-party namespace (docs/CONTRACT.md "Catalogue and install", docs/design/app-distribution.md § 3.6).
//!
//! Ids and publisher ids under `dev.mini` belong to Mini. A manifest declares its own id and publisher, so the declaration proves
//! nothing: the host (`apps::check_namespace`) and the portal (`check_publish`) decide from where a package came, using these
//! two questions only to tell whether a manifest *claims* the namespace.

/// App ids and publisher ids that start with this are Mini's.
pub const FIRST_PARTY_PREFIX: &str = "dev.mini.";
/// The publisher id of the namespace itself (the prefix without the final dot).
pub const FIRST_PARTY_PUBLISHER: &str = "dev.mini";

fn reserved(id: &str) -> bool {
    let id = id.trim();
    id.eq_ignore_ascii_case(FIRST_PARTY_PUBLISHER) || (id.len() > FIRST_PARTY_PREFIX.len() && id[..FIRST_PARTY_PREFIX.len()].eq_ignore_ascii_case(FIRST_PARTY_PREFIX))
}

/// Is `id` an app id in Mini's namespace (`dev.mini.*`)?
pub fn id_is_reserved(id: &str) -> bool {
    reserved(id)
}

/// Is `id` a publisher id in Mini's namespace (`dev.mini` or `dev.mini.*`)?
pub fn publisher_is_reserved(id: &str) -> bool {
    reserved(id)
}

/// Does this manifest claim the namespace, by its app id or by its publisher id?
pub fn manifest_claims(m: &crate::Manifest) -> bool {
    id_is_reserved(&m.id) || publisher_is_reserved(&m.publisher.id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_namespace_is_dev_mini_and_everything_under_it() {
        for yes in ["dev.mini", "dev.mini.notes", "dev.mini.engine.chromium", "DEV.MINI.Notes", " dev.mini.x "] {
            assert!(id_is_reserved(yes) && publisher_is_reserved(yes), "{yes}");
        }
        for no in ["mini", "dev.minimal.notes", "dev.mini-x.notes", "com.dev.mini.notes", "dev.mine.x", "dev.mini.", "", "dev.t.x"] {
            assert!(!id_is_reserved(no), "{no}");
        }
    }

    #[test]
    fn a_manifest_claims_it_by_id_or_by_publisher() {
        let mk = |id: &str, publisher: &str| crate::Manifest { id: id.into(), publisher: crate::Publisher { id: publisher.into(), name: "P".into() }, ..Default::default() };
        assert!(manifest_claims(&mk("dev.mini.notes", "mini")));
        assert!(manifest_claims(&mk("com.acme.crm", "dev.mini")));
        assert!(manifest_claims(&mk("com.acme.crm", "dev.mini.team")));
        assert!(!manifest_claims(&mk("com.acme.crm", "acme")));
        assert!(!manifest_claims(&mk("com.acme.crm", "mini")), "the plain name 'mini' is only a display name, not the namespace");
    }
}
