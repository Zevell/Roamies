// The wake phrase: "Hey Roamies" by default, or the user's own one or two words ("Hey Jarvis", "Jarvis"). A port of
// WakeWord in voice/main.swift (keep the two in step — the Mac helper still forces its own greeting). The phrase is
// heard at the start of something said (the text's start or after a sentence end, with up to two stray words allowed).
// Near-misses the recogniser writes count too ("Romies", "Roamie's", "Roomies"). With a phrase of the user's own the
// greeting is theirs to choose: "hey nova" needs the greeting, "nova" wakes on the word alone at the start of speech.

const GREETINGS: [&str; 5] = ["hey", "hi", "hay", "heya", "hiya"];
const DEFAULT_NAMES: [&str; 2] = ["roamies", "roamie"];

pub struct WakeWord {
    /// The phrase's words, lowercased ("hey", "nova"); the Roamies default keeps its two name variants here.
    names: Vec<String>,
    /// The chosen phrase ("Hey Jarvis"); None for Roamies.
    custom: Option<String>,
}

impl Default for WakeWord {
    fn default() -> Self {
        WakeWord { names: DEFAULT_NAMES.map(String::from).to_vec(), custom: None }
    }
}

/// A word of the text, lowercased without apostrophes ("Roamie's" -> "roamies"), and where it sits (byte offsets).
pub struct Token {
    pub word: String,
    pub start: usize,
    pub end: usize,
}

pub struct Scan {
    pub rest: Option<String>,
    pub distance: Option<usize>,
}

impl WakeWord {
    pub fn custom(&self) -> Option<&str> {
        self.custom.as_deref()
    }

    /// Sets the phrase: one word ("Jarvis") or two ("Hey Jarvis"), letters only; None, "" or Roamies goes back to
    /// Roamies. The rule in sidecar/wakename.mjs; anything else is refused (returns false) and the phrase stays.
    pub fn set_name(&mut self, raw: Option<&str>) -> bool {
        let s = raw.unwrap_or("").to_lowercase();
        let words: Vec<String> = s
            .split_whitespace()
            .map(|w| w.chars().filter(|c| c.is_alphabetic()).collect::<String>())
            .filter(|w| !w.is_empty())
            .collect();
        if words.is_empty() || (words.len() == 1 && DEFAULT_NAMES.contains(&words[0].as_str())) {
            *self = WakeWord::default();
            return true;
        }
        if words.len() > 2 {
            return false;
        }
        // "hey roamies" is the default with its greeting: keep the tuned Roamies rule.
        if words.len() == 2 && DEFAULT_NAMES.contains(&words[1].as_str()) && GREETINGS.contains(&words[0].as_str()) {
            *self = WakeWord::default();
            return true;
        }
        let ok = match words.len() {
            1 => (4..=20).contains(&words[0].chars().count()),
            _ => (2..=20).contains(&words[0].chars().count()) && (4..=20).contains(&words[1].chars().count()),
        };
        if !ok {
            return false;
        }
        let title = |w: &String| {
            let mut cs = w.chars();
            cs.next().map(|f| f.to_uppercase().chain(cs).collect::<String>()).unwrap_or_default()
        };
        self.custom = Some(words.iter().map(&title).collect::<Vec<_>>().join(" "));
        self.names = words;
        true
    }

    /// Whether a heard word (within the allowed edits) is shaped like the phrase's word. Roamies keeps its own tuned rule.
    fn plausible(&self, heard: &str, w: &str) -> bool {
        if self.custom.is_some() {
            heard.chars().next() == w.chars().next() && heard.chars().count() + 1 >= w.chars().count()
        } else {
            heard.starts_with('r') && heard.contains('m') && heard.chars().count() >= 5
        }
    }

    /// Edits allowed for a heard word: a short phrase must be heard exactly ("Nova" mustn't take "Nora"); 6 or 7
    /// letters allow one edit, longer ones two. Roamies keeps its tuned two.
    fn allowed_edits(&self, w: &str) -> i64 {
        if self.custom.is_none() {
            return 2;
        }
        let n = w.chars().count();
        if n >= 8 {
            2
        } else if n >= 6 {
            1
        } else {
            0
        }
    }

    /// What was said after the phrase ("" if nothing yet), or None when the phrase isn't there.
    pub fn match_rest(&self, text: &str) -> Option<String> {
        self.scan(text).rest
    }

    /// The match, plus the closest phrase word's edit distance (None when nothing phrase-shaped was heard).
    pub fn scan(&self, text: &str) -> Scan {
        let words = tokens(text);
        if self.custom.is_some() {
            self.scan_phrase(text, &words)
        } else {
            self.scan_default(text, &words)
        }
    }

    /// The Roamies default: a greeting, then the name, at the start of something said (the text's start or after a
    /// sentence end, with up to two stray words allowed).
    fn scan_default(&self, text: &str, words: &[Token]) -> Scan {
        let mut closest: Option<usize> = None;
        for i in 0..words.len().saturating_sub(1) {
            let w = &words[i];
            if !GREETINGS.contains(&w.word.as_str()) {
                continue;
            }
            let before = &text[if i == 0 { 0 } else { words[i - 1].end }..w.start];
            // Up to two stray words may come first ("um", "okay", a cough heard as "the"); live text rarely has a full stop.
            let at_start = i <= 2 || before.contains(['.', '?', '!']);
            // Only spaces or a comma between greeting and name ("Hey, Roamies").
            if !text[w.end..words[i + 1].start].chars().all(|c| c == ' ' || c == ',') {
                continue;
            }
            let mut candidates = vec![(words[i + 1].word.clone(), words[i + 1].end, self.allowed_edits(""))];
            // Split in two ("Roam ies"): joined, it must be a closer match.
            if i + 2 < words.len() {
                candidates.push((words[i + 1].word.clone() + &words[i + 2].word, words[i + 2].end, self.allowed_edits("") - 1));
            }
            for (name, end, allowed) in candidates {
                let d = self.distance(&name);
                closest = Some(closest.map_or(d, |c| c.min(d)));
                if (d as i64) <= allowed && self.plausible(&name, "") && at_start {
                    let rest = text[end..].trim_start_matches(|c: char| !c.is_alphanumeric());
                    return Scan { rest: Some(rest.trim().to_string()), distance: closest };
                }
            }
        }
        Scan { rest: None, distance: closest }
    }

    /// A phrase of the user's own: its words, in order, at the start of something said. A greeting word in the phrase
    /// ("hey …") also accepts the other greetings ("hi …").
    fn scan_phrase(&self, text: &str, words: &[Token]) -> Scan {
        let names = self.names.clone();
        let mut closest: Option<usize> = None;
        for i in 0..words.len() {
            let before = &text[if i == 0 { 0 } else { words[i - 1].end }..words[i].start];
            // Up to two stray words may come first ("um", "okay", a cough heard as "the"); live text rarely has a full stop.
            let at_start = i <= 2 || before.contains(['.', '?', '!']);
            if !at_start {
                continue;
            }
            let mut end: Option<usize> = None;
            let mut all = true;
            for (j, p) in names.iter().enumerate() {
                let Some(tok) = words.get(i + j) else {
                    all = false;
                    break;
                };
                let greeting = j == 0 && GREETINGS.contains(&p.as_str());
                let mut candidates = vec![(tok.word.clone(), tok.end, self.allowed_edits(p))];
                // The last phrase word may have been heard split in two ("Roam ies"): joined, it must fit.
                if j + 1 == names.len() && i + j + 1 < words.len() {
                    candidates.push((tok.word.clone() + &words[i + j + 1].word, words[i + j + 1].end, self.allowed_edits(p).max(1) - 1));
                }
                let mut matched = false;
                for (heard, hend, allowed) in candidates {
                    let d = edits(&heard, p);
                    closest = Some(closest.map_or(d, |c| c.min(d)));
                    let ok = if greeting {
                        GREETINGS.contains(&heard.as_str())
                    } else {
                        (d as i64) <= allowed && self.plausible(&heard, p)
                    };
                    if ok {
                        matched = true;
                        end = Some(hend);
                        break;
                    }
                }
                if !matched {
                    all = false;
                    break;
                }
            }
            if all {
                let end = end.unwrap_or(words[i].end);
                let rest = text[end..].trim_start_matches(|c: char| !c.is_alphanumeric());
                return Scan { rest: Some(rest.trim().to_string()), distance: closest };
            }
        }
        Scan { rest: None, distance: closest }
    }

    fn distance(&self, word: &str) -> usize {
        self.names.iter().map(|n| edits(word, n)).min().unwrap_or(usize::MAX)
    }
}

/// The words after the first `n` (the heard phrase), trimmed: with 2, "Hey Romy's, what time is it?" → "what time is it?".
pub fn dropping(n: usize, text: &str) -> String {
    if n == 0 {
        return text.to_string();
    }
    let words = tokens(text);
    match words.get(n) {
        Some(w) => text[w.start..].trim().to_string(),
        None => String::new(),
    }
}

pub fn tokens(text: &str) -> Vec<Token> {
    let mut out = Vec::new();
    let mut word = String::new();
    let mut start = usize::MAX;
    for (i, c) in text.char_indices() {
        let lower = c.to_lowercase().next().unwrap_or(c);
        if lower.is_alphabetic() || lower == '\'' {
            if start == usize::MAX {
                start = i;
            }
            word.push(lower);
        } else if !word.is_empty() {
            let end = i;
            let cleaned: String = word.chars().filter(|c| *c != '\'').collect();
            if !cleaned.is_empty() {
                out.push(Token { word: cleaned, start, end });
            }
            word.clear();
            start = usize::MAX;
        }
    }
    if !word.is_empty() {
        let cleaned: String = word.chars().filter(|c| *c != '\'').collect();
        if !cleaned.is_empty() {
            out.push(Token { word: cleaned, start, end: text.len() });
        }
    }
    out
}

pub(crate) fn edits(a: &str, b: &str) -> usize {
    let a: Vec<char> = a.chars().collect();
    let b: Vec<char> = b.chars().collect();
    let mut prev: Vec<usize> = (0..=b.len()).collect();
    for i in 1..=a.len() {
        let mut cur = vec![i];
        for j in 1..=b.len() {
            let cost = if a[i - 1] == b[j - 1] { 0 } else { 1 };
            cur.push((prev[j] + 1).min(cur[j - 1] + 1).min(prev[j - 1] + cost));
        }
        prev = cur;
    }
    prev[b.len()]
}

#[cfg(test)]
mod tests {
    use super::*;

    // The cases from `voice --test-wake`, plus the near-misses and strays found on the way.
    fn check(w: &WakeWord, text: &str, want: Option<&str>) {
        assert_eq!(w.match_rest(text), want.map(str::to_string), "text: {text:?}");
    }

    #[test]
    fn the_phrase_and_its_near_misses() {
        let w = WakeWord::default();
        assert_eq!(w.custom(), None);
        for (text, want) in [
            ("hey roamies", Some("")),
            ("Hey Roamies", Some("")),
            ("hey, roamies", Some("")),
            ("Hey Roamies, open Mail", Some("open Mail")),
            ("hi roamies what time is it", Some("what time is it")),
            ("Um hey Roamies, open Mail", Some("open Mail")),
            ("I'll ask him. Hey Roamies, open Mail", Some("open Mail")),
            // Split in two by the recogniser, and apostrophes it invents.
            ("hey Roam ies, open Mail", Some("open Mail")),
            ("Hey Roamie's, open Mail", Some("open Mail")),
            ("hey Romies", Some("")),
            ("hey Roomies", Some("")),
            ("Hey Romies, open Mail", Some("open Mail")),
            // Not the phrase.
            ("I told him hey Jarvis", None),
            ("hey", None),
            ("hey jarvis", None),
            ("Hey Jarvis", None),
            ("the hey roamies", Some("")), // two stray words are allowed, as before
            ("hey Roamanties", None),
        ] {
            check(&w, text, want);
        }
    }

    #[test]
    fn dropping_takes_the_first_words_off() {
        assert_eq!(dropping(2, "Hey Romy's, what time is it?"), "what time is it?");
        assert_eq!(dropping(2, "Hey Romy's"), "");
        assert_eq!(dropping(3, "Um hey Romy's open Mail"), "open Mail");
        assert_eq!(dropping(0, "open Mail"), "open Mail");
    }

    #[test]
    fn a_phrase_of_the_users_own() {
        let mut w = WakeWord::default();
        assert!(!w.set_name(Some("Bob"))); // 3 letters
        assert!(!w.set_name(Some("a really very long name for this"))); // more than two words
        assert!(w.set_name(Some("Jarvis")));
        assert_eq!(w.custom(), Some("Jarvis"));
        for (text, want) in [
            ("Hey Jarvis", Some("")),          // "hey" is a stray word before the phrase
            ("Jarvis, open Notes", Some("open Notes")),
            ("jarvis what time is it", Some("what time is it")),
            ("Hey Jervis", Some("")),           // one edit in a six-letter name is forgiven
            ("Jarvis is great", Some("is great")), // one word wakes on itself now
            ("I told him Jarvis", None),        // not at the start
            ("Hey Roamies", None),
            ("Um Jarvis, open Mail", Some("open Mail")),
        ] {
            check(&w, text, want);
        }
        // Two words: the greeting is the user's to choose, and the other greetings stand in for it.
        assert!(w.set_name(Some("hey nova")));
        assert_eq!(w.custom(), Some("Hey Nova"));
        for (text, want) in [
            ("Hey Nova, play music", Some("play music")),
            ("hi nova what time is it", Some("what time is it")),
            ("Hey Nola", None),                 // a short phrase's name is heard exactly
            ("Nova is great", None),            // both words are needed
            ("Hey Jarvis", None),
            ("I told him hey Nova", None),      // not at the start
        ] {
            check(&w, text, want);
        }
        // Back to Roamies, and the default's tuned rules return with it.
        assert!(w.set_name(Some("")));
        assert_eq!(w.custom(), None);
        check(&w, "Hey Roamies, open Mail", Some("open Mail"));
        check(&w, "Hey Jarvis", None);
        assert!(w.set_name(None));
    }
}