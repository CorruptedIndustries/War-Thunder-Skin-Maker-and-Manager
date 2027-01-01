//! The text `.blk` a user skin is described by.
use serde::Serialize;

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Replace {
    /// Game texture, without the trailing `*`.
    pub from: String,
    /// File inside the skin folder.
    pub to: String,
}

/// Reads the `replace_tex` / `set_tex` blocks. Skins are hand-written, so this is forgiving:
/// comments, any spacing, missing quotes and unknown blocks are all fine.
pub fn replacements(text: &str) -> Vec<Replace> {
    let mut src = String::with_capacity(text.len());
    let mut it = text.chars().peekable();
    let mut quoted = false;
    while let Some(c) = it.next() {
        match c {
            '"' => { quoted = !quoted; src.push(c) }
            '\n' => { quoted = false; src.push(c) }
            '/' if !quoted && it.peek() == Some(&'/') => { while it.peek().is_some_and(|c| *c != '\n') { it.next(); } }
            '/' if !quoted && it.peek() == Some(&'*') => {
                let mut last = ' ';
                for c in it.by_ref() { if last == '*' && c == '/' { break } last = c; }
            }
            c => src.push(c),
        }
    }
    let mut out: Vec<Replace> = Vec::new();
    for chunk in src.split('}') {
        let Some((head, body)) = chunk.rsplit_once('{') else { continue };
        let kind = head.split_whitespace().last().unwrap_or_default().trim_matches('"');
        if !kind.eq_ignore_ascii_case("replace_tex") && !kind.eq_ignore_ascii_case("set_tex") { continue }
        let get = |key: &str| body.split(['\n', ';']).find_map(|l| {
            // `from:t="a" to:t="b"` may also share a line.
            let at = l.find(&format!("{key}:t"))?;
            let v = l[at + key.len() + 2..].split_once('=')?.1.trim();
            Some(match v.strip_prefix('"') { Some(q) => q.split('"').next()?, None => v.split_whitespace().next()? }.to_string())
        });
        if let (Some(from), Some(to)) = (get("from"), get("to")) {
            out.push(Replace { from: from.trim_end_matches('*').to_lowercase(), to });
        }
    }
    out
}

pub fn write(items: &[Replace]) -> String {
    let mut s = String::from("name:t=\"user\"\r\n");
    for r in items {
        s += &format!("\r\nreplace_tex{{\r\n  from:t=\"{}*\"\r\n  to:t=\"{}\"\r\n}}\r\n", r.from, r.to);
    }
    s
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn hand_written_styles() {
        let t = "name:t=\"user\"\n// replace_tex{ from:t=\"no*\" to:t=\"no\" }\nreplace_tex{\n  from:t=\"A_c*\"\n  to:t=\"a.dds\"\n}\nset_tex { from:t=\"b_c*\" to:t=\"dir/b.tga\" param:t=\"camo_skin_tex\" }\n/* x */ replace_tex{from:t=c_n* ;to:t=\"c // n.dds\"}";
        let r = replacements(t);
        assert_eq!(r.iter().map(|x| (x.from.as_str(), x.to.as_str())).collect::<Vec<_>>(), [("a_c", "a.dds"), ("b_c", "dir/b.tga"), ("c_n", "c // n.dds")]);
        assert_eq!(replacements(&write(&r)), r);
    }
}
