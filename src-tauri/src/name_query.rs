// One reading of a file-name query for every platform.
//
// The Windows/Linux index checks each entry with `matches`. macOS asks
// Spotlight for candidates with `spotlight_expression` and then checks what
// Spotlight cannot judge (`matches_path`, `matches_attributes`), so both sides
// give the same meaning to initials, `!`, `|`, ext:, size: and dm:.
use crate::fastindex::{compile_term, compose_hangul, pattern_in, pattern_position, QChar, INITIALS};
use crate::{category_extensions, now_millis, parse_size_bytes};
use chrono::{Datelike, Local, Months, NaiveDate, TimeZone};
use serde_json::Value;

/// The calendar words Everything users type: thisyear, lastyear, thismonth,
/// lastmonth, 2026, 2026-12, 2026-12-31. Returns the first day and the day after the last.
fn calendar_range(value: &str, today: NaiveDate) -> Option<(NaiveDate, NaiveDate)> {
    let year = |y: i32| Some((NaiveDate::from_ymd_opt(y, 1, 1)?, NaiveDate::from_ymd_opt(y + 1, 1, 1)?));
    let month = |y: i32, m: u32| {
        let from = NaiveDate::from_ymd_opt(y, m, 1)?;
        Some((from, from.checked_add_months(Months::new(1))?))
    };
    match value {
        "yesterday" => Some((today.pred_opt()?, today)),
        "thisyear" => year(today.year()),
        "lastyear" => year(today.year() - 1),
        "thismonth" => month(today.year(), today.month()),
        "lastmonth" => {
            let previous = today.checked_sub_months(Months::new(1))?;
            month(previous.year(), previous.month())
        }
        _ => {
            let parts: Vec<&str> = value.split(['-', '/', '.']).collect();
            if parts[0].len() != 4 { return None; }
            let y: i32 = parts[0].parse().ok().filter(|y| (1970..3000).contains(y))?;
            match parts[1..] {
                [] => year(y),
                [m] => month(y, m.parse().ok()?),
                [m, d] => {
                    let from = NaiveDate::from_ymd_opt(y, m.parse().ok()?, d.parse().ok()?)?;
                    Some((from, from.succ_opt()?))
                }
                _ => None,
            }
        }
    }
}

fn local_millis(day: NaiveDate) -> u64 {
    day.and_hms_opt(0, 0, 0)
        .and_then(|midnight| Local.from_local_datetime(&midnight).earliest())
        .map_or(0, |time| time.timestamp_millis().max(0) as u64)
}

const HUGE_BYTES: u64 = 16 * 1024 * 1024;

#[derive(Debug, PartialEq)]
struct Clause {
    text: String,
    negated: bool,
    // Set when the word holds bare initial consonants (ㅈㅇ).
    pattern: Option<Vec<QChar>>,
}

impl Clause {
    fn new(text: &str, negated: bool, composing: bool) -> Clause {
        let text = text.to_lowercase();
        // A half-typed last syllable only matters next to initials here; plain
        // words keep their literal meaning.
        let pattern = compile_term(&text, false).map(|pattern| if composing { compile_term(&text, true).unwrap_or(pattern) } else { pattern });
        Clause { text, negated, pattern }
    }

    fn matches(&self, target: &str) -> bool {
        let found = match &self.pattern {
            Some(pattern) => pattern_in(target, pattern),
            None if self.text.contains(['*', '?']) => wildcard_match(&self.text, target),
            None => target.contains(&self.text),
        };
        found != self.negated
    }
}

/// `*` is any run of characters, `?` exactly one. As in Everything, a word with
/// a wildcard describes the whole name: `*.xlsx`, `test?.txt`.
fn wildcard_match(pattern: &str, text: &str) -> bool {
    let pattern: Vec<char> = pattern.chars().collect();
    let text: Vec<char> = text.chars().collect();
    let (mut p, mut t) = (0, 0);
    // Where to resume when the characters after the last `*` do not fit.
    let mut retry: Option<(usize, usize)> = None;
    while t < text.len() {
        match pattern.get(p) {
            Some('*') => {
                retry = Some((p + 1, t));
                p += 1;
            }
            Some(&c) if c == '?' || c == text[t] => {
                p += 1;
                t += 1;
            }
            _ => match retry {
                Some((after_star, start)) => {
                    retry = Some((after_star, start + 1));
                    p = after_star;
                    t = start + 1;
                }
                None => return false,
            },
        }
    }
    pattern[p..].iter().all(|c| *c == '*')
}

/// Alternatives joined by `|`; one word is a group of one.
#[derive(Debug, PartialEq)]
struct Group {
    clauses: Vec<Clause>,
    // The word as typed, for Spotlight: "(주)" keeps its parentheses there.
    literal: String,
    // From `path:`, so it is looked for in the whole path.
    path: bool,
}

#[derive(Debug, Default, PartialEq)]
pub struct NameQuery {
    groups: Vec<Group>,
    path_target: bool,
    extensions: Vec<String>,
    want_dir: Option<bool>,
    sizes: Vec<(char, u64)>,
    modified_within: Vec<u64>,
    /// dm:2026, dm:lastmonth: local-calendar range in milliseconds, end excluded.
    modified_between: Vec<(u64, u64)>,
    starred: bool,
    tags: Vec<String>,
}

fn size_matches((operator, bytes): (char, u64), size: u64) -> bool {
    match operator {
        'G' => size >= bytes,
        'L' => size <= bytes,
        '>' => size > bytes,
        '<' => size < bytes,
        _ => size == bytes,
    }
}

impl NameQuery {
    /// `composing` means the last word is still being typed in an IME.
    pub fn parse(query: &str, composing: bool) -> NameQuery {
        let query = compose_hangul(query);
        let mut parsed = NameQuery::default();
        let last = query.split_whitespace().count().saturating_sub(1);
        for (position, token) in query.split_whitespace().enumerate() {
            let clean = token.trim_matches(|character| matches!(character, '"' | '\'' | '(' | ')'));
            let lower = clean.to_lowercase();
            if lower.ends_with(':') {
                let category = lower.trim_end_matches(':');
                if category == "folder" || category == "directory" { parsed.want_dir = Some(true); continue; }
                if category == "file" { parsed.want_dir = Some(false); continue; }
                let extensions = category_extensions(category);
                if !extensions.is_empty() {
                    parsed.extensions.extend(extensions.iter().map(|value| (*value).to_string()));
                    continue;
                }
            }
            if let Some(value) = lower.strip_prefix("ext:") {
                parsed.extensions.extend(value.split([',', ';']).filter(|item| !item.is_empty()).map(|item| item.trim_start_matches('.').to_string()));
                continue;
            }
            if let Some(value) = lower.strip_prefix("path:").or_else(|| lower.strip_prefix("p:")) {
                parsed.path_target = true;
                if !value.is_empty() {
                    parsed.groups.push(Group { clauses: vec![Clause { text: value.to_string(), negated: false, pattern: None }], literal: value.to_string(), path: true });
                }
                continue;
            }
            if let Some(value) = lower.strip_prefix("size:") {
                if value == "huge" { parsed.sizes.push(('G', HUGE_BYTES)); }
                if value == "empty" { parsed.sizes.push(('=', 0)); parsed.want_dir = Some(false); }
                parsed.sizes.extend(parse_size_bytes(value));
                continue;
            }
            if let Some(value) = lower.strip_prefix("dm:") {
                match value {
                    "today" => parsed.modified_within.push(86_400),
                    "lastweek" => parsed.modified_within.push(7 * 86_400),
                    _ => {
                        if let Some((from, to)) = calendar_range(value, Local::now().date_naive()) {
                            parsed.modified_between.push((local_millis(from), local_millis(to)));
                        }
                    }
                }
                continue;
            }
            if lower == "starred:" || lower == "star:" { parsed.starred = true; continue; }
            if let Some(tag) = lower.strip_prefix("tag:") { parsed.tags.push(tag.to_string()); continue; }
            if lower.starts_with("content:") || lower.starts_with("dupe:") { continue; }
            let composing = composing && position == last;
            let clauses = clean
                .split('|')
                .filter_map(|item| {
                    let (negated, value) = match item.strip_prefix(['!', '-']) {
                        Some(value) => (true, value),
                        None => (false, item),
                    };
                    // A lone "!" is a condition the user has not finished typing.
                    (!value.is_empty()).then(|| Clause::new(value, negated, composing && !negated))
                })
                .collect::<Vec<_>>();
            if !clauses.is_empty() {
                // Unbalanced parentheses are query grouping: (보고서 !초안)
                let typed = token.trim_matches('"');
                let balanced = typed.matches('(').count() == typed.matches(')').count();
                parsed.groups.push(Group { literal: if balanced { typed.to_string() } else { lower }, clauses, path: false });
            }
        }
        parsed
    }

    /// Everything the query asks of a file, on a full record.
    pub fn matches(&self, record: &Value) -> bool {
        if !self.matches_attributes(record) { return false; }
        if self.starred && !record.get("starred").and_then(Value::as_bool).unwrap_or(false) { return false; }
        let tagged = |tag: &String| record.get("tags").and_then(Value::as_array).is_some_and(|tags| tags.iter().filter_map(Value::as_str).any(|value| value.eq_ignore_ascii_case(tag)));
        if !self.tags.iter().all(tagged) { return false; }
        // Files copied from a Mac carry decomposed names on every system.
        let target = compose_hangul(record.get(if self.path_target { "fullPath" } else { "name" }).and_then(Value::as_str).unwrap_or("")).to_lowercase();
        self.groups.iter().all(|group| group.clauses.iter().any(|clause| clause.matches(&target)))
    }

    /// Type, extension, size and date. Size and date are skipped when the OS
    /// would not let us read them.
    pub fn matches_attributes(&self, record: &Value) -> bool {
        let is_dir = record.get("isDir").and_then(Value::as_bool).unwrap_or(false);
        if self.want_dir.is_some_and(|expected| expected != is_dir) { return false; }
        if !self.extensions.is_empty() {
            let extension = record.get("ext").and_then(Value::as_str).unwrap_or("").to_lowercase();
            if is_dir || !self.extensions.contains(&extension) { return false; }
        }
        if cfg!(target_os = "macos") && record.get("metaUnknown").and_then(Value::as_bool).unwrap_or(false) {
            return true;
        }
        let number = |key: &str| record.get(key).and_then(Value::as_u64).unwrap_or(0);
        let now = now_millis();
        self.sizes.iter().all(|rule| size_matches(*rule, number("size")))
            && self.modified_within.iter().all(|seconds| number("mtime") >= now.saturating_sub(seconds * 1000))
            && self.modified_between.iter().all(|&(from, to)| (from..to).contains(&number("mtime")))
    }

    /// Plain words are Spotlight's to judge. Its match is wider than ours
    /// (accents, wildcards, 사 finds 산) and must not lose results here.
    fn judged_by_spotlight(&self, group: &Group) -> bool {
        !group.path
            // Spotlight has `*` but no `?`: "test?.txt" would find nothing.
            && group.clauses.iter().all(|clause| !clause.negated && clause.pattern.is_none() && !clause.text.contains('?'))
            && (group.clauses.len() == 1 || !self.path_target)
    }

    /// `dc:`, `regex:` and other prefixes this search does not know. The Mac
    /// search has always left them out rather than finding nothing.
    fn is_unknown_function(group: &Group) -> bool {
        !group.path && group.clauses.len() == 1 && !group.clauses[0].negated && group.clauses[0].text.contains(':')
    }

    /// What Spotlight only narrowed: initials, `!`, path: and ext:.
    pub fn matches_path(&self, full_path: &str) -> bool {
        // Spotlight reports decomposed names (ㅈ+ㅣ+ㄱ), whatever is on disk.
        let path = compose_hangul(full_path).to_lowercase();
        let name = path.rsplit('/').next().unwrap_or(&path);
        if !self.extensions.is_empty() && !name.rsplit_once('.').is_some_and(|(_, extension)| self.extensions.iter().any(|value| value == extension)) {
            return false;
        }
        let target = if self.path_target { path.as_str() } else { name };
        self.groups
            .iter()
            .filter(|group| !self.judged_by_spotlight(group) && !Self::is_unknown_function(group))
            .all(|group| group.clauses.iter().any(|clause| clause.matches(target)))
    }

    /// The Spotlight query for every file that could match (possibly more), or
    /// None when the query holds nothing the Mac name search can look for.
    /// `file_name_only` leaves out the display name (see `name_like`).
    pub fn spotlight_expression(&self, file_name_only: bool) -> Option<String> {
        let name_contains = |term: &str| name_like(&format!("*{}*", escape(term)), file_name_only);
        let mut parts = Vec::new();
        for group in self.groups.iter().filter(|group| !Self::is_unknown_function(group)) {
            if self.judged_by_spotlight(group) && group.clauses.len() == 1 {
                parts.push(name_contains(&group.literal));
            } else if !group.path && !self.path_target && group.clauses.iter().all(|clause| !clause.negated) {
                parts.push(any_of(group.clauses.iter().map(|clause| match &clause.pattern {
                    Some(pattern) => pattern_expression(pattern, &name_contains),
                    None => name_contains(&clause.text.replace('?', "*")),
                }).collect()));
            }
        }
        if !self.extensions.is_empty() {
            parts.push(any_of(self.extensions.iter().map(|value| name_like(&format!("*.{}", escape(value)), file_name_only)).collect()));
        }
        if self.want_dir == Some(true) {
            parts.push(IS_DIRECTORY.to_string());
        }
        for rule in &self.sizes {
            let operator = match rule.0 { 'G' => ">=", 'L' => "<=", '>' => ">", '<' => "<", _ => "==" };
            let expression = format!("kMDItemFSSize {operator} {}", rule.1);
            // Folders count as size 0 here but have no size in Spotlight.
            parts.push(if size_matches(*rule, 0) { any_of(vec![expression, IS_DIRECTORY.to_string()]) } else { expression });
        }
        for seconds in &self.modified_within {
            parts.push(format!("kMDItemFSContentChangeDate >= $time.now(-{seconds})"));
        }
        let now = now_millis();
        for &(from, to) in &self.modified_between {
            parts.push(format!("kMDItemFSContentChangeDate >= $time.now(-{})", now.saturating_sub(from) / 1000 + 1));
            // A range that has not ended yet needs no upper bound.
            if to < now { parts.push(format!("kMDItemFSContentChangeDate <= $time.now(-{})", (now - to) / 1000)); }
        }
        match parts.len() {
            // Only exclusions: look at every name. ("*" alone matches nothing.)
            0 if self.want_dir.is_some() || self.groups.iter().any(|group| !Self::is_unknown_function(group)) => Some("kMDItemFSName != \"\"".to_string()),
            0 => None,
            1 => parts.pop(),
            _ => Some(format!("({})", parts.join(" && "))),
        }
    }
}

const IS_DIRECTORY: &str = "kMDItemContentTypeTree == \"public.directory\"";

fn escape(term: &str) -> String {
    term.replace('\\', "\\\\").replace('"', "\\\"")
}

/// kMDItemFSName alone misses many names that do match: "*index.*" finds
/// nothing and "*보고서*" skips about a quarter. The Finder display name has no
/// such gaps but can hide the extension, so both are asked.
fn name_like(pattern: &str, file_name_only: bool) -> String {
    if file_name_only { return format!("kMDItemFSName == \"{pattern}\"cd"); }
    format!("(kMDItemFSName == \"{pattern}\"cd || kMDItemDisplayName == \"{pattern}\"cd)")
}

fn joined(mut parts: Vec<String>, operator: &str) -> String {
    if parts.len() == 1 { parts.remove(0) } else { format!("({})", parts.join(operator)) }
}

fn any_of(parts: Vec<String>) -> String {
    joined(parts, " || ")
}

/// Spotlight compares decomposed text, so an initial can be asked for as its
/// own letter (U+1100 block). Each piece is a separate condition: a single
/// "*ㅈ*ㅇ*" does not backtrack and misses names. Order is checked afterwards.
fn pattern_expression(pattern: &[QChar], name_contains: &dyn Fn(&str) -> String) -> String {
    let mut parts: Vec<String> = Vec::new();
    let mut add = |part: String| if !parts.contains(&part) { parts.push(part); };
    let mut run = String::new();
    for query in pattern.iter().copied().map(Some).chain([None]) {
        if let Some(QChar::Exact(c)) = query {
            run.push(c);
            continue;
        }
        if !run.is_empty() { add(name_contains(&std::mem::take(&mut run))); }
        match query {
            Some(QChar::Initial(initial)) => {
                let letter = char::from_u32(0x1100 + initial).unwrap_or_default();
                let typed = INITIALS[initial as usize];
                add(any_of(vec![name_contains(&letter.to_string()), name_contains(&typed.to_string())]));
            }
            Some(QChar::Prefix(initial, medial)) => {
                let open: String = [0x1100 + initial, 0x1161 + medial].into_iter().filter_map(char::from_u32).collect();
                add(name_contains(&open));
            }
            _ => {}
        }
    }
    joined(parts, " && ")
}

/// How well a name matches, as in the fast index: 0 exact name, 1 starts with
/// the first word, 2 word start, 3 anywhere. Combined with recency in
/// fastindex::relevance_score; a clicked column overrides it.
pub struct NameRank {
    whole: String,
    first: Option<(String, Option<Vec<QChar>>)>,
}

impl NameRank {
    pub fn new(terms: &[String]) -> NameRank {
        let whole = compose_hangul(&terms.join(" ")).to_lowercase();
        let first = terms.first().map(|term| {
            let term = compose_hangul(term).to_lowercase();
            let pattern = compile_term(&term, false);
            (term, pattern)
        });
        NameRank { whole, first }
    }

    pub fn rank(&self, name: &str) -> u8 {
        let lower = compose_hangul(name).to_lowercase();
        let stem = lower.rsplit_once('.').map(|(stem, _)| stem).filter(|stem| !stem.is_empty()).unwrap_or(&lower);
        if !self.whole.is_empty() && (lower == self.whole || stem == self.whole) {
            return 0;
        }
        let Some((first, pattern)) = &self.first else { return 3 };
        let start = match pattern {
            Some(pattern) => pattern_position(&lower, pattern),
            None => lower.find(first.as_str()).map(|byte| lower[..byte].chars().count()),
        };
        match start {
            Some(0) => 1,
            Some(position) if lower.chars().nth(position - 1).is_some_and(|c| !c.is_alphanumeric()) => 2,
            _ => 3,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::borrow::Cow;
    use serde_json::json;

    // "직인" the way macOS reports it.
    fn decomposed(text: &str) -> String {
        text.chars()
            .flat_map(|c| match (c as u32).checked_sub(0xAC00).filter(|offset| *offset < 11_172) {
                Some(offset) => {
                    let last = (offset % 28 > 0).then_some(0x11A7 + offset % 28);
                    [Some(0x1100 + offset / 588), Some(0x1161 + offset % 588 / 28), last].into_iter().flatten().filter_map(char::from_u32).collect()
                }
                None => vec![c],
            })
            .collect()
    }

    fn file(name: &str, size: u64, days_old: u64) -> Value {
        json!({ "name": name, "fullPath": format!("/Users/me/{name}"), "ext": name.rsplit_once('.').map_or("", |(_, ext)| ext).to_lowercase(), "size": size, "mtime": now_millis() - days_old * 86_400_000, "isDir": false })
    }

    #[test]
    fn hangul_is_composed_and_other_text_is_kept() {
        for text in ["직인 날인 대장.hwp", "값싼 닭 꿰맴", "가", "report v2.pdf", "ㅈㅇ"] {
            assert_eq!(compose_hangul(&decomposed(text)), text);
            assert_eq!(compose_hangul(text), text);
        }
        assert!(matches!(compose_hangul("직인.hwp"), Cow::Borrowed(_)));
    }

    #[test]
    fn conditions_mean_the_same_for_index_records_and_spotlight_paths() {
        let names = ["직인 날인 대장.hwp", "보고서 초안.hwp", "보고서 최종.PDF", "주민 명단.xlsx", "Draft Report.pdf"];
        let cases: [(&str, &[usize]); 9] = [
            ("ㅈㅇ", &[0]),
            ("ㅂㄱㅅ !초안", &[2]),
            ("보고서 -초안", &[2]),
            ("보고서 !", &[1, 2]),
            ("!보고서 !draft", &[0, 3]),
            ("직인|명단", &[0, 3]),
            ("ㅈㅇ|report", &[0, 4]),
            ("초안|!보고서", &[0, 1, 3, 4]),
            ("(보고서 !초안)", &[2]),
        ];
        for (query, expected) in cases {
            let parsed = NameQuery::parse(query, false);
            let on_index: Vec<usize> = (0..names.len()).filter(|i| parsed.matches(&file(names[*i], 1, 1))).collect();
            assert_eq!(on_index, expected, "index: {query}");
            let from_mac: Vec<usize> = (0..names.len()).filter(|i| parsed.matches(&file(&decomposed(names[*i]), 1, 1))).collect();
            assert_eq!(from_mac, expected, "decomposed: {query}");
            // Plain words are not checked on a path, so only look at the rest.
            for (position, name) in names.iter().enumerate() {
                let kept = parsed.matches_path(&format!("/Users/me/{}", decomposed(name)));
                assert!(kept || !expected.contains(&position), "path: {query} dropped {name}");
            }
        }
        assert!(!NameQuery::parse("보고서 !초안", false).matches_path(&format!("/Users/me/{}", decomposed(names[1]))));
        assert!(!NameQuery::parse("ㅈㅇ", false).matches_path(&format!("/Users/me/{}", decomposed(names[3]))));
        // A folder name does not count, only the file name does.
        assert!(NameQuery::parse("!초안", false).matches_path(&format!("/Users/me/{}/a.txt", decomposed("초안"))));
        assert!(!NameQuery::parse("path:초안", false).matches_path(&format!("/Users/me/{}/a.txt", decomposed("보고"))));
    }

    #[test]
    fn wildcards_describe_the_whole_name() {
        let names = ["예산.xlsx", "예산.xlsx.bak", "test1.txt", "test12.txt", "보고서 최종.PDF"];
        let cases: [(&str, &[usize]); 10] = [
            ("*.xlsx", &[0]),
            ("*.XLSX", &[0]),
            ("test?.txt", &[2]),
            ("test*.txt", &[2, 3]),
            ("*예산*", &[0, 1]),
            ("보고서*.pdf", &[4]),
            ("*.xlsx|*.pdf", &[0, 4]),
            ("예산 !*.bak", &[0]),
            ("*", &[0, 1, 2, 3, 4]),
            ("예산*최종", &[]),
        ];
        for (query, expected) in cases {
            let parsed = NameQuery::parse(query, false);
            let found: Vec<usize> = (0..names.len()).filter(|i| parsed.matches(&file(names[*i], 1, 1))).collect();
            assert_eq!(found, expected, "{query}");
        }
        // Repeated stars must not blow up on a long name.
        assert!(!wildcard_match(&"*a".repeat(40), &"a".repeat(39)));
        assert!(!wildcard_match(&format!("{}b", "a*".repeat(60)), &"a".repeat(4000)));
    }

    #[test]
    fn extension_size_and_date_filter_records() {
        let old = file("a.hwp", 20 * 1024 * 1024, 3);
        let new = file("b.PDF", 100, 0);
        let hits = |query: &str| { let parsed = NameQuery::parse(query, false); (parsed.matches(&old), parsed.matches(&new)) };
        assert_eq!(hits("ext:hwp"), (true, false));
        assert_eq!(hits("ext:.HWP;pdf"), (true, true));
        assert_eq!(hits("ext:hwp,pdf size:>1mb"), (true, false));
        assert_eq!(hits("size:<=100"), (false, true));
        assert_eq!(hits("size:100"), (false, true));
        assert_eq!(hits("size:huge"), (true, false));
        assert_eq!(hits("size:empty"), (false, false));
        assert!(NameQuery::parse("size:empty", false).matches(&file("빈.txt", 0, 1)));
        assert_eq!(hits("dm:today"), (false, true));
        assert_eq!(hits("dm:lastweek"), (true, true));
        let folder = json!({ "name": "c.hwp", "fullPath": "/c.hwp", "ext": "", "size": 0, "mtime": now_millis(), "isDir": true });
        assert!(!NameQuery::parse("ext:hwp", false).matches(&folder));
        assert!(NameQuery::parse("folder:", false).matches(&folder));
        assert!(NameQuery::parse("size:<1mb", false).matches(&folder));
    }

    #[test]
    fn calendar_words_cross_the_new_year() {
        let day = |y, m, d| NaiveDate::from_ymd_opt(y, m, d).unwrap();
        let today = day(2027, 1, 1);
        let range = |value: &str| calendar_range(value, today);
        assert_eq!(range("thisyear"), Some((day(2027, 1, 1), day(2028, 1, 1))));
        assert_eq!(range("lastyear"), Some((day(2026, 1, 1), day(2027, 1, 1))));
        assert_eq!(range("yesterday"), Some((day(2026, 12, 31), day(2027, 1, 1))));
        assert_eq!(range("lastmonth"), Some((day(2026, 12, 1), day(2027, 1, 1))));
        assert_eq!(range("thismonth"), Some((day(2027, 1, 1), day(2027, 2, 1))));
        assert_eq!(range("2028-02"), Some((day(2028, 2, 1), day(2028, 3, 1))));
        assert_eq!(range("2026"), range("lastyear"));
        assert_eq!(range("2026-12-31"), Some((day(2026, 12, 31), day(2027, 1, 1))));
        for bad in ["2026-13", "26", "tomorrow", "2026-02-30", "2026-1-2-3"] { assert_eq!(range(bad), None, "{bad}"); }

        let last_second = local_millis(day(2027, 1, 1)) - 1000;
        let record = |mtime: u64| json!({ "name": "결산.hwp", "fullPath": "/결산.hwp", "ext": "hwp", "size": 1, "mtime": mtime, "isDir": false });
        assert!(NameQuery::parse("dm:2026", false).matches(&record(last_second)));
        assert!(!NameQuery::parse("dm:2026", false).matches(&record(last_second + 1000)));
    }

    #[test]
    fn spotlight_expression_covers_each_condition() {
        let expression = |query: &str| NameQuery::parse(query, false).spotlight_expression(false);
        let some = |text: &str| Some(text.to_string());
        let has = |word: &str| format!("(kMDItemFSName == \"*{word}*\"cd || kMDItemDisplayName == \"*{word}*\"cd)");
        let ends = |word: &str| format!("(kMDItemFSName == \"*{word}\"cd || kMDItemDisplayName == \"*{word}\"cd)");
        assert_eq!(expression("kakao"), Some(has("kakao")));
        assert_eq!(expression("(주) *.hwp"), Some(format!("({} && {})", has("(주)"), has("*.hwp"))));
        assert_eq!(expression("a\"b\\"), Some(has("a\\\"b\\\\")));
        assert_eq!(expression("보고서|초안"), Some(format!("({} || {})", has("보고서"), has("초안"))));
        assert_eq!(NameQuery::parse("kakao", false).spotlight_expression(true), some("kMDItemFSName == \"*kakao*\"cd"));
        // Exclusions are never handed to Spotlight: its accent folding would drop too much.
        assert_eq!(expression("보고서 !초안"), Some(has("보고서")));
        assert_eq!(expression("(보고서 !초안)"), Some(has("보고서")));
        assert_eq!(expression("!초안"), some("kMDItemFSName != \"\""));
        assert_eq!(expression("ext:hwp,pdf"), Some(format!("({} || {})", ends(".hwp"), ends(".pdf"))));
        assert_eq!(expression("size:>1kb"), some("kMDItemFSSize > 1024"));
        assert_eq!(expression("size:<1kb"), some("(kMDItemFSSize < 1024 || kMDItemContentTypeTree == \"public.directory\")"));
        assert_eq!(expression("dm:today"), some("kMDItemFSContentChangeDate >= $time.now(-86400)"));
        let initial = format!("({} || {})", has("\u{110C}"), has("ㅈ"));
        assert_eq!(expression("ㅈㅈ"), Some(initial.clone()));
        assert_eq!(expression("보고ㅈ"), Some(format!("({} && {initial})", has("보고"))));
        // Nothing the Mac name search knows how to look for.
        for query in ["starred:", "tag:급함", "dc:today", "!", ""] {
            assert_eq!(expression(query), None, "{query}");
        }
    }

    #[test]
    fn plain_words_are_left_to_spotlight() {
        for query in ["보고서", "café", "*.hwp 상반기", "news-au", "보고서|초안", "dc:today"] {
            assert!(NameQuery::parse(query, true).matches_path("/d/아무거나.txt"), "{query}");
        }
        // Typing 직인 after an initial: the open syllable still matches 인.
        assert!(NameQuery::parse("ㅈ이", true).matches_path("/직인.hwp"));
        assert!(!NameQuery::parse("ㅈ이", false).matches_path("/직인.hwp"));
    }

    #[test]
    fn question_mark_is_checked_here_on_the_mac() {
        let parsed = NameQuery::parse("시험?.txt", false);
        assert_eq!(parsed.spotlight_expression(true).as_deref(), Some("kMDItemFSName == \"*시험*.txt*\"cd"));
        let kept = |name: &str| parsed.matches_path(&format!("/d/{}", decomposed(name)));
        assert_eq!((kept("시험1.txt"), kept("시험12.txt"), kept("시험.txt"), kept("새 시험1.txt")), (true, false, false, false));
    }

    #[test]
    fn rank_understands_decomposed_names_and_initials() {
        let rank = |term: &str, name: &str| NameRank::new(&[term.to_string()]).rank(&decomposed(name));
        assert_eq!(rank("직인", "직인.hwp"), 0);
        assert_eq!(rank("ㅈㅇ", "직인 대장.hwp"), 1);
        assert_eq!(rank("ㅈㅇ", "새 직인.hwp"), 2);
        assert_eq!(rank("직인", "새직인.hwp"), 3);
    }
}
