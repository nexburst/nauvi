//! Cluster text made safe to show: event and status messages, reasons and
//! other strings a cluster (or whoever can write to it) controls are
//! printed by the CLI and passed to an AI assistant by `nauvi mcp`.
//!
//! C0/C1 control characters (ESC sequences start with one), bidi controls
//! and zero-width characters are dropped, so such text cannot reorder,
//! restyle or hide what the reader sees.

/// `s` on one line: control, bidi and zero-width characters dropped,
/// whitespace runs (line breaks included) turned into one space.
pub fn single_line(s: &str) -> String {
    visible(s).split_whitespace().collect::<Vec<_>>().join(" ")
}

/// `s` with its lines kept: every line break (`\r\n`, `\r`, U+0085,
/// U+2028, U+2029) becomes `\n`, tabs, vertical tabs and form feeds
/// become a space, and the other control, bidi and zero-width characters
/// are dropped.
pub fn multi_line(s: &str) -> String {
    s.replace("\r\n", "\n")
        .split(['\n', '\r', '\u{85}', '\u{2028}', '\u{2029}'])
        .map(|line| visible(&line.replace(['\t', '\u{0B}', '\u{0C}'], " ")))
        .collect::<Vec<_>>()
        .join("\n")
}

/// At most `max` characters of `s`, with `…` when cut.
pub fn shorten(s: &str, max: usize) -> String {
    match s.char_indices().nth(max) {
        Some((i, _)) => format!("{}…", &s[..i]),
        None => s.to_string(),
    }
}

/// Cluster text (an event or status message, a reason) on one line
/// ([`single_line`]: no control, bidi or zero-width
/// characters), shortened to `max` characters.
pub fn one_line(s: &str, max: usize) -> String {
    shorten(&single_line(s), max)
}

/// `s` without control characters (whitespace kept), bidi controls and
/// zero-width characters.
fn visible(s: &str) -> String {
    s.chars()
        .filter(|&c| c.is_whitespace() || !is_hidden(c))
        .collect()
}

/// Whether `c` is never shown as written: a C0/C1 control character (an
/// escape sequence the terminal would act on, a NUL, also a tab or a line
/// break) or one of the invisible format characters [`single_line`] and
/// [`multi_line`] drop (bidi controls, zero-width characters and the
/// like), which can make text read other than it is.
pub fn is_hidden(c: char) -> bool {
    c.is_control() || is_invisible_format(c)
}

/// The characters that show nothing as written (#676): every format
/// character (general category Cf: bidi marks, embeddings, overrides and
/// isolates, zero-width space and joiners, word joiner, invisible
/// operators, byte order mark, soft hyphen, tag characters, prepended
/// concatenation marks…), plus the combining grapheme joiner, the Hangul
/// fillers, the whole tag block and the default-ignorable characters that
/// are not Cf (#690: Khmer inherent vowels, Mongolian free variation
/// selectors, variation selectors: an emoji's VS16 too, so a red heart
/// with VS16 shows as the plain U+2764), and the unassigned
/// default-ignorable code points fonts draw as nothing (U+2065,
/// U+FFF0-FFF8, U+E0000-E0FFF). `INVISIBLE` in
/// `desktop/ui-src/src/lib/shownName.ts` is the same set; both are checked
/// against `src/text_hidden.txt`.
fn is_invisible_format(c: char) -> bool {
    use unicode_general_category::{get_general_category, GeneralCategory};
    matches!(
        c,
        '\u{034F}'
            | '\u{115F}'
            | '\u{1160}'
            | '\u{17B4}'..='\u{17B5}'
            | '\u{180B}'..='\u{180D}'
            | '\u{180F}'
            | '\u{2065}'
            | '\u{3164}'
            | '\u{FE00}'..='\u{FE0F}'
            | '\u{FFA0}'
            | '\u{FFF0}'..='\u{FFF8}'
            | '\u{E0000}'..='\u{E0FFF}'
    ) || get_general_category(c) == GeneralCategory::Format
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shorten_adds_an_ellipsis() {
        assert_eq!(shorten("abcdef", 3), "abc…");
        assert_eq!(shorten("abc", 3), "abc");
    }

    #[test]
    fn single_line_drops_controls_and_joins_lines() {
        assert_eq!(
            single_line("  a\u{1b}[31m\u{202E}b\u{200B}\r\n\tc\u{FEFF}\u{2060} "),
            "a[31mb c"
        );
        assert_eq!(single_line("café 日本"), "café 日本");
    }

    #[test]
    fn multi_line_keeps_line_breaks_only() {
        assert_eq!(
            multi_line("one\u{1b}[2J\r\ntwo\u{2066}\u{200D}\rthree\u{85}four\tfive\u{7}"),
            "one[2J\ntwo\nthree\nfour five"
        );
    }

    #[test]
    fn multi_line_turns_vertical_tabs_and_form_feeds_into_spaces() {
        assert_eq!(multi_line("a\u{0B}b\u{0C}c\r\nd"), "a b c\nd");
        assert_eq!(single_line("a\u{0B}\u{0C}b"), "a b");
    }

    #[test]
    fn invisible_characters_are_dropped() {
        let hidden = "\u{AD}\u{34F}\u{180E}\u{2061}\u{2062}\u{2063}\u{2064}\u{3164}\
                      \u{FFF9}\u{FFFA}\u{FFFB}\u{E0000}\u{E0041}\u{E007F}";
        assert_eq!(multi_line(&format!("a{hidden}b")), "ab");
        assert_eq!(single_line(&format!("a{hidden}b")), "ab");
    }

    /// The set is exactly the ranges of `src/text_hidden.txt`, which the
    /// UI's `INVISIBLE` is checked against too.
    #[test]
    fn invisible_format_is_the_shared_list() {
        let mut want = std::collections::BTreeSet::new();
        for line in include_str!("text_hidden.txt").lines() {
            let line = line.trim();
            if line.is_empty() || line.starts_with('#') {
                continue;
            }
            let (a, b) = line.split_once('-').unwrap_or((line, line));
            let (a, b) = (
                u32::from_str_radix(a, 16).unwrap(),
                u32::from_str_radix(b, 16).unwrap(),
            );
            want.extend(a..=b);
        }
        let got: std::collections::BTreeSet<u32> = (0..=0x10FFFF)
            .filter_map(char::from_u32)
            .filter(|&c| is_invisible_format(c))
            .map(|c| c as u32)
            .collect();
        assert_eq!(got, want);
    }

    #[test]
    fn is_hidden_covers_controls_bidi_and_invisible_characters() {
        for c in [
            '\u{0}',
            '\u{1b}',
            '\u{7f}',
            '\u{9b}',
            '\n',
            '\t',
            '\u{200E}',
            '\u{200F}',
            '\u{061C}',
            '\u{202E}',
            '\u{2066}',
            '\u{200B}',
            '\u{FEFF}',
            '\u{AD}',
            '\u{34F}',
            '\u{180E}',
            '\u{2064}',
            '\u{3164}',
            '\u{FFFB}',
            '\u{E0041}',
            '\u{17B4}',
            '\u{17B5}',
            '\u{180B}',
            '\u{180F}',
            '\u{FE0F}',
            '\u{E0100}',
            '\u{E01EF}',
            '\u{2065}',
            '\u{FFF0}',
            '\u{FFF8}',
            '\u{E0080}',
            '\u{E0200}',
            '\u{E0FFF}',
        ] {
            assert!(is_hidden(c), "{:x}", c as u32);
        }
        for c in [
            'a', 'é', 'ж', '中', ' ', '-', '\u{2010}', '\u{1810}', '\u{FE10}', '\u{2764}',
        ] {
            assert!(!is_hidden(c), "{c}");
        }
    }

    #[test]
    fn hostile_messages_lose_every_sequence_introducer() {
        // OSC (title, hyperlink, clipboard), CSI, DCS, both as ESC
        // sequences and as C1 characters (also APC, PM, SOS), plus bidi
        // and zero-width characters.
        let hostile = "deny\u{1b}]0;pwned\u{7}\u{1b}]8;;https://evil/\u{1b}\\link\
                       \u{1b}]52;c;cm0gLXJm\u{7}\u{1b}[2J\u{1b}[1;1H\u{1b}P1$qm\u{1b}\\\
                       \u{9b}31m\u{9d}0;x\u{9c}\u{90}q\u{9c}\u{9f}apc\u{9e}\u{98}\
                       \u{202E}evil\u{202C}\u{200B}\u{2066}\u{FEFF}end";
        for out in [multi_line(hostile), single_line(hostile)] {
            assert!(
                !out.chars()
                    .any(|c| c.is_control() || is_invisible_format(c)),
                "{out:?}"
            );
        }
        assert_eq!(
            multi_line(hostile),
            "deny]0;pwned]8;;https://evil/\\link]52;c;cm0gLXJm[2J[1;1HP1$qm\\\
             31m0;xqapcevilend"
        );
    }
}
