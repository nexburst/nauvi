//! The cluster hotbar (#683): the clusters a user pinned to the bar at the
//! left edge of the window, in the order they put them, each with a short
//! label of their own.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use specta::Type;

/// At most this many clusters are kept on the bar.
pub(crate) const HOTBAR_MAX: usize = 30;
/// A label is at most this many characters (it fits the narrow bar).
pub(crate) const HOTBAR_LABEL_MAX: usize = 4;

/// One cluster on the hotbar.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(default)]
pub(crate) struct HotbarItem {
    /// The context id.
    pub(crate) context: String,
    /// The label the user typed (`""`: made from the cluster's name).
    pub(crate) label: String,
}

/// `items` without empty or repeated contexts, labels trimmed and cut to
/// `HOTBAR_LABEL_MAX` characters (control characters dropped), at most
/// `HOTBAR_MAX` of them.
pub(crate) fn normalized(items: Vec<HotbarItem>) -> Vec<HotbarItem> {
    let mut out: Vec<HotbarItem> = Vec::new();
    for item in items {
        if item.context.is_empty() || out.iter().any(|o| o.context == item.context) {
            continue;
        }
        let label: String = item
            .label
            .chars()
            .filter(|c| !c.is_control())
            .collect::<String>()
            .trim()
            .chars()
            .take(HOTBAR_LABEL_MAX)
            .collect();
        out.push(HotbarItem {
            context: item.context,
            label: label.trim().to_string(),
        });
    }
    out.truncate(HOTBAR_MAX);
    out
}

/// `hotbar` as read from the file: one bad entry is skipped, keeping the
/// others.
pub(crate) fn lenient<'de, D>(d: D) -> Result<Vec<HotbarItem>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let Value::Array(entries) = Value::deserialize(d)? else {
        return Ok(Vec::new());
    };
    Ok(normalized(
        entries
            .into_iter()
            .filter_map(|v| serde_json::from_value::<HotbarItem>(v).ok())
            .collect(),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::settings::{parse, Settings, SettingsPatch, Theme};

    fn item(context: &str, label: &str) -> HotbarItem {
        HotbarItem {
            context: context.into(),
            label: label.into(),
        }
    }

    #[test]
    fn the_hotbar_is_empty_until_a_cluster_is_pinned() {
        assert!(Settings::default().hotbar.is_empty());
        assert!(parse("{}").unwrap().hotbar.is_empty());
    }

    #[test]
    fn a_patch_keeps_the_hotbar_clean() {
        let mut s = Settings::default();
        s.apply(SettingsPatch {
            hotbar: Some(vec![
                item("prod", " PRODUCTION "),
                item("", "x"),
                item("prod", "again"),
                item("dev", "d\u{7}v"),
            ]),
            ..Default::default()
        });
        assert_eq!(s.hotbar, [item("prod", "PROD"), item("dev", "dv")]);

        let many = (0..40).map(|i| item(&format!("c{i}"), "")).collect();
        s.apply(SettingsPatch {
            hotbar: Some(many),
            ..Default::default()
        });
        assert_eq!(s.hotbar.len(), HOTBAR_MAX);
    }

    #[test]
    fn the_hotbar_survives_a_restart_and_a_bad_entry_keeps_the_others() {
        let mut s = Settings::default();
        s.apply(SettingsPatch {
            hotbar: Some(vec![item("kind", "K"), item("prod", "")]),
            ..Default::default()
        });
        let saved = serde_json::to_string(&s).unwrap();
        assert_eq!(parse(&saved).unwrap().hotbar, s.hotbar);

        let s = parse(r#"{"hotbar":[{"context":"a"},3,{"context":"b","label":7},{"context":"c","label":"C"}],"theme":"light"}"#).unwrap();
        assert_eq!(s.hotbar, [item("a", ""), item("c", "C")]);
        assert_eq!(s.theme, Theme::Light);
        let s = parse(r#"{"hotbar":"oops","theme":"dark"}"#).unwrap();
        assert!(s.hotbar.is_empty());
        assert_eq!(s.theme, Theme::Dark);
    }
}
