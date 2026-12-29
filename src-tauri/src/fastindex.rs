// Dawith's own file index: a compact in-memory table of every file name,
// searched on all CPU cores, and saved to disk so the next start is instant.
//
// Each entry keeps only what the result list needs. Folder paths are stored
// once and shared by index, and lowercased names are precomputed so a search
// is nothing but substring checks over a flat array.
use rayon::prelude::*;
use std::borrow::Cow;
use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{BufReader, BufWriter, Read, Write};
use std::path::Path;

#[derive(Clone)]
pub struct Entry {
    pub name: Box<str>,
    /// Lowercased name with Hangul in whole syllables, only for matching.
    pub lower: Box<str>,
    pub dir: u32,
    pub size: u64,
    pub mtime: u64,
    pub is_dir: bool,
    // False once the file was deleted; skipped by search and not saved.
    pub alive: bool,
}

/// Column the result list is sorted by; Relevance is the default ranking.
#[derive(Clone, Copy, PartialEq, Debug, Default)]
pub enum SortKey {
    #[default]
    Relevance,
    Name,
    Path,
    Size,
    Modified,
    Extension,
}

impl SortKey {
    pub fn from_option(value: Option<&str>) -> SortKey {
        match value {
            Some("name") => SortKey::Name,
            Some("path") => SortKey::Path,
            Some("size") => SortKey::Size,
            Some("mtime") | Some("modified") => SortKey::Modified,
            Some("ext") | Some("extension") => SortKey::Extension,
            _ => SortKey::Relevance,
        }
    }
}

pub fn now_millis() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|time| time.as_millis() as u64).unwrap_or(0)
}

/// One score for the default result order: how well the name matches
/// (rank 0 exact, 1 starts with the query, 2 word start, 3 anywhere) plus
/// how recently the file changed. Recency starts at 40 points and fades
/// with a half-life of about four months, so a file changed this week with
/// the word in its name can pass an old exact match, while old files need
/// a better name match to stay on top.
pub fn relevance_score(rank: u8, mtime: u64, now: u64) -> u32 {
    let accuracy = [100u32, 70, 50, 30][rank.min(3) as usize];
    let age_days = now.saturating_sub(mtime) as f64 / 86_400_000.0;
    let recency = if mtime == 0 { 0.0 } else { 40.0 * (-age_days / 180.0).exp() };
    accuracy + recency.round() as u32
}

fn extension_of(lower: &str) -> &str {
    lower.rsplit_once('.').map(|(_, ext)| ext).unwrap_or("")
}

/// Extension used for sorting; folders have none even if their name has a dot.
pub fn entry_extension(entry: &Entry) -> &str {
    if entry.is_dir { "" } else { extension_of(&entry.lower) }
}

/// Joins decomposed Hangul (macOS file names) into whole syllables. Other
/// decomposed letters, such as accented Latin ones, are left as they are.
pub fn compose_hangul(text: &str) -> Cow<'_, str> {
    if !text.chars().any(|c| ('\u{1100}'..='\u{11FF}').contains(&c)) {
        return Cow::Borrowed(text);
    }
    let mut composed = String::with_capacity(text.len());
    for c in text.chars() {
        let code = c as u32;
        let previous = composed.chars().next_back().map_or(0, |last| last as u32);
        let joined = match code {
            0x1161..=0x1175 if (0x1100..=0x1112).contains(&previous) => Some(0xAC00 + ((previous - 0x1100) * 21 + (code - 0x1161)) * 28),
            0x11A8..=0x11C2 if (0xAC00..=0xD7A3).contains(&previous) && (previous - 0xAC00) % 28 == 0 => Some(previous + code - 0x11A7),
            _ => None,
        };
        match joined.and_then(char::from_u32) {
            Some(syllable) => {
                composed.pop();
                composed.push(syllable);
            }
            None => composed.push(c),
        }
    }
    Cow::Owned(composed)
}

/// Files copied from a Mac keep decomposed names (ㅂ+ㅗ+ㄱ...) on Windows and
/// Linux too, while the keyboard types whole syllables.
fn search_key(name: &str) -> String {
    compose_hangul(name).to_lowercase()
}

#[derive(Default)]
pub struct FastIndex {
    pub dirs: Vec<Box<str>>,
    pub entries: Vec<Entry>,
    // Lowercased folder path -> folder id, built on first use by live updates.
    dir_map: HashMap<String, u32>,
}

const MAGIC: &[u8; 8] = b"DWSIDX01";

impl FastIndex {
    pub fn add_dir(&mut self, path: &str) -> u32 {
        self.dirs.push(path.into());
        (self.dirs.len() - 1) as u32
    }

    pub fn push(&mut self, dir: u32, name: &str, size: u64, mtime: u64, is_dir: bool) {
        self.entries.push(Entry { name: name.into(), lower: search_key(name).into(), dir, size, mtime, is_dir, alive: true });
    }

    fn folder_id(&mut self, path: &str) -> u32 {
        if self.dir_map.len() != self.dirs.len() {
            self.dir_map = self.dirs.iter().enumerate().map(|(id, dir)| (dir.to_lowercase(), id as u32)).collect();
        }
        let key = path.to_lowercase();
        if let Some(id) = self.dir_map.get(&key) {
            return *id;
        }
        let id = self.add_dir(path);
        self.dir_map.insert(key, id);
        id
    }

    fn find(&self, dir: u32, name: &str) -> Option<usize> {
        let key = search_key(name);
        // Both spellings of a name can sit in one folder as two files.
        self.entries
            .par_iter()
            .position_any(|entry| entry.alive && entry.dir == dir && entry.lower.as_ref() == key && (entry.name.as_ref() == name || entry.name.to_lowercase() == name.to_lowercase()))
    }

    /// Adds a new file or folder, or refreshes size and time of a known one.
    pub fn upsert(&mut self, folder: &str, name: &str, size: u64, mtime: u64, is_dir: bool) {
        let dir = self.folder_id(folder);
        match self.find(dir, name) {
            Some(position) => {
                let entry = &mut self.entries[position];
                entry.size = size;
                entry.mtime = mtime;
                entry.is_dir = is_dir;
            }
            None => self.push(dir, name, size, mtime, is_dir),
        }
    }

    /// Marks a deleted file, or a deleted folder with everything inside it.
    pub fn remove(&mut self, folder: &str, name: &str) {
        let dir = self.folder_id(folder);
        let Some(position) = self.find(dir, name) else { return };
        let was_dir = self.entries[position].is_dir;
        self.entries[position].alive = false;
        if was_dir {
            let full = self.full_path(&self.entries[position].clone()).to_lowercase();
            let inside: HashSet<u32> = self
                .dirs
                .iter()
                .enumerate()
                .filter(|(_, dir)| {
                    let dir = dir.to_lowercase();
                    dir.strip_prefix(full.as_str()).is_some_and(|rest| rest.is_empty() || rest.starts_with(['\\', '/']))
                })
                .map(|(id, _)| id as u32)
                .collect();
            for entry in self.entries.iter_mut().filter(|entry| inside.contains(&entry.dir)) {
                entry.alive = false;
            }
        }
    }

    pub fn dir_of(&self, entry: &Entry) -> &str {
        self.dirs.get(entry.dir as usize).map(|dir| dir.as_ref()).unwrap_or("")
    }

    pub fn full_path(&self, entry: &Entry) -> String {
        let dir = self.dir_of(entry);
        if dir.is_empty() {
            entry.name.to_string()
        } else if dir.ends_with('\\') || dir.ends_with('/') {
            format!("{dir}{}", entry.name)
        } else {
            let separator = if dir.contains('\\') { '\\' } else { std::path::MAIN_SEPARATOR };
            format!("{dir}{separator}{}", entry.name)
        }
    }

    /// Indexes of entries whose lowercased name contains every term and that
    /// pass `keep`, sorted by name; returns at most `limit` plus the total.
    pub fn search<F>(&self, terms: &[String], limit: usize, keep: F) -> (Vec<u32>, usize)
    where
        F: Fn(&FastIndex, &Entry) -> bool + Sync,
    {
        self.search_typed(terms, false, limit, keep)
    }

    pub fn search_typed<F>(&self, terms: &[String], composing: bool, limit: usize, keep: F) -> (Vec<u32>, usize)
    where
        F: Fn(&FastIndex, &Entry) -> bool + Sync,
    {
        self.search_sorted(terms, composing, SortKey::Relevance, false, limit, keep)
    }

    /// 0 = the name (without extension) is exactly the query, 1 = it starts
    /// with the first word, 2 = the word starts after a space or punctuation,
    /// 3 = anywhere else.
    fn rank(lower: &str, term: &str, pattern: Option<&Vec<QChar>>, whole: &str) -> u8 {
        let stem = lower.rsplit_once('.').map(|(stem, _)| stem).filter(|stem| !stem.is_empty()).unwrap_or(lower);
        if !whole.is_empty() && (lower == whole || stem == whole) {
            return 0;
        }
        let start = match pattern {
            Some(pattern) => pattern_position(lower, pattern),
            None => lower.find(term).map(|byte| lower[..byte].chars().count()),
        };
        match start {
            Some(0) => 1,
            Some(position) => match lower.chars().nth(position - 1) {
                Some(c) if !c.is_alphanumeric() => 2,
                _ => 3,
            },
            None => 3,
        }
    }

    /// Like `search`, with Korean initial-consonant matching and, when
    /// `composing`, a still-being-typed last syllable.
    /// Search sorted by a result-list column (or by relevance), ascending
    /// unless `descending`.
    pub fn search_sorted<F>(&self, terms: &[String], composing: bool, sort: SortKey, descending: bool, limit: usize, keep: F) -> (Vec<u32>, usize)
    where
        F: Fn(&FastIndex, &Entry) -> bool + Sync,
    {
        let last = terms.len().saturating_sub(1);
        let patterns: Vec<Option<Vec<QChar>>> = terms.iter().enumerate().map(|(position, term)| compile_term(term, composing && position == last)).collect();
        let matches_name = |lower: &str| {
            terms.iter().zip(&patterns).all(|(term, pattern)| match pattern {
                Some(pattern) => pattern_in(lower, pattern),
                None => lower.contains(term.as_str()),
            })
        };
        let mut hits: Vec<u32> = self
            .entries
            .par_iter()
            .enumerate()
            .filter(|(_, entry)| entry.alive && matches_name(&entry.lower) && keep(self, entry))
            .map(|(index, _)| index as u32)
            .collect();
        let total = hits.len();
        // Match quality and recency together decide the order (see relevance_score).
        let whole = terms.join(" ");
        let first_term = terms.first().map(String::as_str).unwrap_or("");
        let first_pattern = patterns.first().and_then(Option::as_ref);
        let now = now_millis();
        let scores: HashMap<u32, u32> = if sort != SortKey::Relevance {
            HashMap::new()
        } else {
            hits.par_iter()
                .map(|hit| {
                    let entry = &self.entries[*hit as usize];
                    let rank = if first_term.is_empty() { 3 } else { Self::rank(&entry.lower, first_term, first_pattern, &whole) };
                    (*hit, relevance_score(rank, entry.mtime, now))
                })
                .collect()
        };
        let by_name = |a: &u32, b: &u32| -> Ordering {
            let (ea, eb) = (&self.entries[*a as usize], &self.entries[*b as usize]);
            let ordering = match sort {
                SortKey::Relevance => {
                    let score = |hit: &u32| scores.get(hit).copied().unwrap_or(0);
                    score(b).cmp(&score(a)).then_with(|| eb.mtime.cmp(&ea.mtime)).then_with(|| ea.lower.cmp(&eb.lower))
                }
                SortKey::Name => ea.lower.cmp(&eb.lower),
                SortKey::Path => self.dir_of(ea).cmp(self.dir_of(eb)).then_with(|| ea.lower.cmp(&eb.lower)),
                SortKey::Size => ea.size.cmp(&eb.size).then_with(|| ea.lower.cmp(&eb.lower)),
                SortKey::Modified => ea.mtime.cmp(&eb.mtime).then_with(|| ea.lower.cmp(&eb.lower)),
                // Folders have no extension even if their name has a dot.
                SortKey::Extension => entry_extension(ea).cmp(entry_extension(eb)).then_with(|| ea.lower.cmp(&eb.lower)),
            }
            .then_with(|| ea.dir.cmp(&eb.dir));
            if descending && sort != SortKey::Relevance { ordering.reverse() } else { ordering }
        };
        if hits.len() > limit && limit > 0 {
            hits.select_nth_unstable_by(limit - 1, by_name);
            hits.truncate(limit);
        }
        hits.par_sort_unstable_by(by_name);
        (hits, total)
    }

    pub fn save(&self, path: &Path) -> std::io::Result<()> {
        let temp = path.with_extension("tmp");
        {
            let mut out = BufWriter::with_capacity(1 << 20, fs::File::create(&temp)?);
            out.write_all(MAGIC)?;
            write_u32(&mut out, self.dirs.len() as u32)?;
            for dir in &self.dirs {
                write_str(&mut out, dir)?;
            }
            let alive = self.entries.iter().filter(|entry| entry.alive).count();
            write_u32(&mut out, alive as u32)?;
            for entry in self.entries.iter().filter(|entry| entry.alive) {
                write_str(&mut out, &entry.name)?;
                write_u32(&mut out, entry.dir)?;
                out.write_all(&entry.size.to_le_bytes())?;
                out.write_all(&entry.mtime.to_le_bytes())?;
                out.write_all(&[entry.is_dir as u8])?;
            }
            out.flush()?;
        }
        fs::rename(temp, path)
    }

    pub fn load(path: &Path) -> std::io::Result<FastIndex> {
        let mut input = BufReader::with_capacity(1 << 20, fs::File::open(path)?);
        let mut magic = [0u8; 8];
        input.read_exact(&mut magic)?;
        if &magic != MAGIC {
            return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, "unknown index format"));
        }
        let dir_count = read_u32(&mut input)? as usize;
        let mut dirs = Vec::with_capacity(dir_count);
        for _ in 0..dir_count {
            dirs.push(read_str(&mut input)?.into_boxed_str());
        }
        let entry_count = read_u32(&mut input)? as usize;
        let mut raw = Vec::with_capacity(entry_count);
        for _ in 0..entry_count {
            let name = read_str(&mut input)?;
            let dir = read_u32(&mut input)?;
            let mut eight = [0u8; 8];
            input.read_exact(&mut eight)?;
            let size = u64::from_le_bytes(eight);
            input.read_exact(&mut eight)?;
            let mtime = u64::from_le_bytes(eight);
            let mut flag = [0u8; 1];
            input.read_exact(&mut flag)?;
            raw.push((name, dir, size, mtime, flag[0] != 0));
        }
        // Lowercasing millions of names is the slow part of loading; do it on all cores.
        let entries = raw
            .into_par_iter()
            .map(|(name, dir, size, mtime, is_dir)| Entry { lower: search_key(&name).into(), name: name.into(), dir, size, mtime, is_dir, alive: true })
            .collect();
        Ok(FastIndex { dirs, entries, dir_map: HashMap::new() })
    }
}


// Korean typing goes through partial states (ㅈ → 지 → 직 → 직ㅇ → 직이 →
// 직인). Plain substring search finds nothing for most of them, so the result
// list flickered empty on almost every key. A search word can therefore
// contain:
//   - a bare initial consonant (ㅈ): matches any syllable starting with it,
//     so "ㅈㅇ" finds 직인, 주인, 저장 ... (초성 검색)
//   - while the IME is still composing, a last syllable without a final
//     consonant (이): matches any syllable with the same start (인, 일, 있 ...)
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum QChar {
    Exact(char),
    Initial(u32),
    Prefix(u32, u32),
}

const SYLLABLE_BASE: u32 = 0xAC00;
const SYLLABLE_LAST: u32 = 0xD7A3;
// Compatibility jamo (what a keyboard types) for the 19 initial consonants.
pub const INITIALS: [char; 19] = ['ㄱ', 'ㄲ', 'ㄴ', 'ㄷ', 'ㄸ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅃ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅉ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'];

fn syllable_parts(c: char) -> Option<(u32, u32, u32)> {
    let code = c as u32;
    if !(SYLLABLE_BASE..=SYLLABLE_LAST).contains(&code) {
        return None;
    }
    let offset = code - SYLLABLE_BASE;
    Some((offset / 588, (offset % 588) / 28, offset % 28))
}

/// Turns a search word into a pattern, or None when plain substring search
/// is enough. `composing` means the last character is still being typed.
pub fn compile_term(term: &str, composing: bool) -> Option<Vec<QChar>> {
    let chars: Vec<char> = term.chars().collect();
    let mut special = false;
    let pattern = chars
        .iter()
        .enumerate()
        .map(|(position, c)| {
            if let Some(initial) = INITIALS.iter().position(|jamo| jamo == c) {
                special = true;
                return QChar::Initial(initial as u32);
            }
            if composing && position + 1 == chars.len() {
                if let Some((initial, medial, 0)) = syllable_parts(*c) {
                    special = true;
                    return QChar::Prefix(initial, medial);
                }
            }
            QChar::Exact(*c)
        })
        .collect();
    special.then_some(pattern)
}

fn char_matches(query: QChar, c: char) -> bool {
    match query {
        QChar::Exact(expected) => c == expected,
        QChar::Initial(initial) => c == INITIALS[initial as usize] || syllable_parts(c).is_some_and(|(i, _, _)| i == initial),
        QChar::Prefix(initial, medial) => syllable_parts(c).is_some_and(|(i, m, _)| i == initial && m == medial),
    }
}

/// Character position of the first match of `pattern` in `name`.
pub fn pattern_position(name: &str, pattern: &[QChar]) -> Option<usize> {
    let mut rest = name.chars();
    let mut position = 0;
    loop {
        let mut probe = rest.clone();
        if pattern.iter().all(|query| probe.next().is_some_and(|c| char_matches(*query, c))) {
            return Some(position);
        }
        rest.next()?;
        position += 1;
    }
}

/// True when `pattern` occurs anywhere in `name` (no allocation).
pub fn pattern_in(name: &str, pattern: &[QChar]) -> bool {
    if pattern.is_empty() {
        return true;
    }
    let mut rest = name.chars();
    loop {
        let mut probe = rest.clone();
        if pattern.iter().all(|query| probe.next().is_some_and(|c| char_matches(*query, c))) {
            return true;
        }
        if rest.next().is_none() {
            return false;
        }
    }
}

fn write_u32(out: &mut impl Write, value: u32) -> std::io::Result<()> {
    out.write_all(&value.to_le_bytes())
}

fn write_str(out: &mut impl Write, value: &str) -> std::io::Result<()> {
    write_u32(out, value.len() as u32)?;
    out.write_all(value.as_bytes())
}

fn read_u32(input: &mut impl Read) -> std::io::Result<u32> {
    let mut four = [0u8; 4];
    input.read_exact(&mut four)?;
    Ok(u32::from_le_bytes(four))
}

fn read_str(input: &mut impl Read) -> std::io::Result<String> {
    let len = read_u32(input)? as usize;
    let mut bytes = vec![0u8; len];
    input.read_exact(&mut bytes)?;
    String::from_utf8(bytes).map_err(|error| std::io::Error::new(std::io::ErrorKind::InvalidData, error))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sorts_by_each_column_both_ways() {
        let mut index = FastIndex::default();
        let a = index.add_dir(r"C:A");
        let b = index.add_dir(r"C:B");
        index.push(b, "보고서 가.pdf", 300, 10, false);
        index.push(a, "보고서 나.hwp", 100, 30, false);
        index.push(a, "보고서 다.xlsx", 200, 20, false);
        let order = |sort: SortKey, desc: bool| -> Vec<String> {
            let (hits, _) = index.search_sorted(&["보고서".to_string()], false, sort, desc, 10, |_, _| true);
            hits.iter().map(|i| index.entries[*i as usize].name.to_string()).collect()
        };
        assert_eq!(order(SortKey::Size, false), vec!["보고서 나.hwp", "보고서 다.xlsx", "보고서 가.pdf"]);
        assert_eq!(order(SortKey::Size, true), vec!["보고서 가.pdf", "보고서 다.xlsx", "보고서 나.hwp"]);
        assert_eq!(order(SortKey::Modified, true)[0], "보고서 나.hwp");
        assert_eq!(order(SortKey::Path, false)[2], "보고서 가.pdf");
        assert_eq!(order(SortKey::Extension, false), vec!["보고서 나.hwp", "보고서 가.pdf", "보고서 다.xlsx"]);
        assert_eq!(order(SortKey::Name, true)[0], "보고서 다.xlsx");
        // Only the top `limit` come back, still in the requested order.
        let (hits, total) = index.search_sorted(&["보고서".to_string()], false, SortKey::Size, true, 1, |_, _| true);
        assert_eq!((total, index.entries[hits[0] as usize].size), (3, 300));
    }

    #[test]
    fn relevance_is_match_quality_then_newest() {
        let mut index = FastIndex::default();
        let dir = index.add_dir(r"C:Docs");
        index.push(dir, "잘잇수다", 0, 100, true);
        index.push(dir, "잘잇수다", 0, 300, true);
        index.push(dir, "회의 잘잇.hwp", 1, 900, false);
        index.push(dir, "잘잇.pdf", 1, 50, false);
        index.push(dir, "프로젝트잘잇.txt", 1, 999, false);
        let (hits, _) = index.search_typed(&["잘잇".to_string()], false, 10, |_, _| true);
        let order: Vec<(String, u64)> = hits.iter().map(|i| (index.entries[*i as usize].name.to_string(), index.entries[*i as usize].mtime)).collect();
        assert_eq!(order, vec![
            ("잘잇.pdf".to_string(), 50),          // exact name
            ("잘잇수다".to_string(), 300),         // starts with, newer first
            ("잘잇수다".to_string(), 100),
            ("회의 잘잇.hwp".to_string(), 900),    // word start
            ("프로젝트잘잇.txt".to_string(), 999), // anywhere
        ]);
    }

    #[test]
    fn recent_files_rise_with_match_quality() {
        let day = 86_400_000u64;
        let now = now_millis();
        let mut index = FastIndex::default();
        let dir = index.add_dir(r"C:Docs");
        index.push(dir, "잘잇수다", 0, now - 900 * day, true);          // starts with, 2.5 years old
        index.push(dir, "잘잇.pdf", 1, now - 700 * day, false);          // exact, 2 years old
        index.push(dir, "잘잇수다 카드뉴스.pdf", 1, now - 3 * day, false); // starts with, this week
        index.push(dir, "회의 잘잇.hwp", 1, now - day, false);           // word start, yesterday
        index.push(dir, "프로젝트잘잇.txt", 1, now - 400 * day, false);  // anywhere, a year old
        let (hits, _) = index.search_typed(&["잘잇".to_string()], false, 10, |_, _| true);
        let names: Vec<String> = hits.iter().map(|i| index.entries[*i as usize].name.to_string()).collect();
        assert_eq!(names, vec![
            "잘잇수다 카드뉴스.pdf", // 70 + 39
            "잘잇.pdf",              // 100 + 1
            "회의 잘잇.hwp",         // 50 + 40
            "잘잇수다",              // 70 + 0
            "프로젝트잘잇.txt",      // 30 + 4
        ]);
        // Recency fades: today 40, about four months 20, a year about 5.
        assert_eq!(relevance_score(3, now, now), 70);
        assert_eq!(relevance_score(3, now - 125 * day, now), 50);
        assert!(relevance_score(3, now - 365 * day, now) <= 36);
    }

    #[test]
    fn korean_initials_and_composing_syllables() {
        let mut index = FastIndex::default();
        let dir = index.add_dir(r"C:Docs");
        for name in ["직인 날인 대장.hwp", "주민 명단.xlsx", "저장소.txt", "직원 교육.pdf", "report.pdf"] {
            index.push(dir, name, 1, 1, false);
        }
        let names = |terms: &[&str], composing: bool| -> Vec<String> {
            let terms: Vec<String> = terms.iter().map(|t| t.to_string()).collect();
            let (hits, _) = index.search_typed(&terms, composing, 10, |_, _| true);
            hits.iter().map(|i| index.entries[*i as usize].name.to_string()).collect()
        };
        // 초성 only
        assert_eq!(names(&["ㅈㅇ"], false), vec!["직원 교육.pdf", "직인 날인 대장.hwp"]);
        assert_eq!(names(&["ㅈ"], false).len(), 4);
        // mixed syllable + initial while typing 직ㅇ
        assert_eq!(names(&["직ㅇ"], true), vec!["직원 교육.pdf", "직인 날인 대장.hwp"]);
        // composing last syllable 이 matches 인, finished 직이 matches nothing
        assert_eq!(names(&["직이"], true), vec!["직인 날인 대장.hwp"]);
        assert!(names(&["직이"], false).is_empty());
        // plain words unchanged
        assert_eq!(names(&["주민"], false), vec!["주민 명단.xlsx"]);
        assert_eq!(names(&["pdf"], false).len(), 2);
    }

    #[test]
    fn names_copied_from_a_mac_are_found_by_typed_hangul() {
        let mac = "\u{1107}\u{1169}\u{1100}\u{1169}\u{1109}\u{1165}.hwp"; // 보고서.hwp, decomposed
        let mut index = FastIndex::default();
        let docs = index.add_dir(r"C:\Docs");
        index.push(docs, mac, 1, 1, false);
        let count = |index: &FastIndex, term: &str| index.search(&[term.to_string()], 10, |_, _| true).1;
        assert_eq!((count(&index, "보고서"), count(&index, "ㅂㄱㅅ")), (1, 1));
        // The stored name, used to open the file, is untouched.
        assert_eq!(index.full_path(&index.entries[0]), format!(r"C:\Docs\{mac}"));
        // The same name typed on Windows is another file; removing one keeps the other.
        index.upsert(r"C:\Docs", "보고서.hwp", 2, 2, false);
        assert_eq!(count(&index, "보고서"), 2);
        index.remove(r"C:\Docs", mac);
        assert_eq!(count(&index, "보고서"), 1);
    }

    #[test]
    fn live_updates_add_refresh_and_remove() {
        let mut index = FastIndex::default();
        let docs = index.add_dir(r"C:\Docs");
        index.push(docs, "Project", 0, 1, true);
        let project = index.add_dir(r"C:\Docs\Project");
        index.push(project, "plan.txt", 5, 1, false);

        index.upsert(r"C:\Docs", "새 보고서.hwp", 10, 2, false);
        assert_eq!(index.search(&["보고서".to_string()], 10, |_, _| true).1, 1);
        index.upsert(r"c:\docs", "새 보고서.HWP", 99, 3, false);
        let (hits, total) = index.search(&["보고서".to_string()], 10, |_, _| true);
        assert_eq!((total, index.entries[hits[0] as usize].size), (1, 99));

        index.remove(r"C:\Docs", "새 보고서.hwp");
        assert_eq!(index.search(&["보고서".to_string()], 10, |_, _| true).1, 0);
        // Removing a folder hides what was inside it, and saving drops them.
        index.remove(r"C:\Docs", "Project");
        assert_eq!(index.search(&["plan".to_string()], 10, |_, _| true).1, 0);
        let home = index.add_dir("/home/me");
        index.push(home, "일", 0, 1, true);
        let inner = index.add_dir("/home/me/일/안");
        index.push(inner, "깊은 파일.txt", 5, 1, false);
        let near = index.add_dir("/home/me/일정");
        index.push(near, "남는 파일.txt", 5, 1, false);
        index.remove("/home/me", "일");
        assert_eq!(index.search(&["깊은".to_string()], 10, |_, _| true).1, 0);
        assert_eq!(index.search(&["남는".to_string()], 10, |_, _| true).1, 1);
        index.remove("/home/me/일정", "남는 파일.txt");
        let file = std::env::temp_dir().join(format!("dawith-live-{}.bin", std::process::id()));
        index.save(&file).unwrap();
        let loaded = FastIndex::load(&file).unwrap();
        let _ = fs::remove_file(&file);
        assert_eq!(loaded.entries.len(), 0);
    }

    #[test]
    fn search_sorts_filters_and_survives_save_load() {
        let mut index = FastIndex::default();
        let docs = index.add_dir(r"C:\Users\me\Documents");
        let desk = index.add_dir(r"C:\Users\me\Desktop");
        index.push(docs, "2026 보고서.hwp", 10, 1, false);
        index.push(desk, "돌봄 대응 안내문.HWP", 20, 2, false);
        index.push(docs, "보고서 모음", 0, 3, true);
        index.push(desk, "Photo.png", 30, 4, false);

        let (hits, total) = index.search(&["보고서".to_string()], 10, |_, _| true);
        assert_eq!(total, 2);
        let names: Vec<&str> = hits.iter().map(|i| index.entries[*i as usize].name.as_ref()).collect();
        // A name that starts with the word ranks above one that has it later.
        assert_eq!(names, vec!["보고서 모음", "2026 보고서.hwp"]);

        // Case-insensitive, with a caller filter.
        let (hits, _) = index.search(&["hwp".to_string()], 10, |_, entry| !entry.is_dir);
        assert_eq!(hits.len(), 2);
        let (hits, total) = index.search(&[], 1, |_, _| true);
        assert_eq!((hits.len(), total), (1, 4));
        assert_eq!(index.full_path(&index.entries[1]), r"C:\Users\me\Desktop\돌봄 대응 안내문.HWP");

        let file = std::env::temp_dir().join(format!("dawith-fastindex-{}.bin", std::process::id()));
        index.save(&file).unwrap();
        let loaded = FastIndex::load(&file).unwrap();
        let _ = fs::remove_file(&file);
        assert_eq!(loaded.entries.len(), 4);
        assert_eq!(loaded.dirs.len(), 2);
        let (hits, _) = loaded.search(&["대응".to_string()], 10, |_, _| true);
        assert_eq!(loaded.full_path(&loaded.entries[hits[0] as usize]), r"C:\Users\me\Desktop\돌봄 대응 안내문.HWP");
        assert_eq!(loaded.entries[hits[0] as usize].size, 20);
    }
}
