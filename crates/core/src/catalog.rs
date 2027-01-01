//! Which vehicles exist, what they are called, and which model each one uses. All of it is read from the install.
use crate::Result;
use dagor::{blk::{Block, Value}, vromfs::Archive};
use rayon::prelude::*;
use serde::Serialize;
use std::{collections::{BTreeMap, HashMap}, path::Path};

#[derive(Debug, Clone, Serialize)]
pub struct Vehicle {
    pub id: String,
    pub name: String,
    pub short: String,
    pub nation: String,
    /// `aviation` or `helicopters`.
    pub kind: String,
    pub rank: i32,
    pub model: String,
    /// Battle rating in arcade, realistic and simulator battles.
    pub br: [f32; 3],
    /// Empty for researchable vehicles, else `premium`, `squadron` or `event`.
    pub special: &'static str,
    /// Its place in the game's tree: column, position from the top, and the folder it shares with others.
    pub column: usize,
    pub order: usize,
    pub group: String,
    pub group_name: String,
    /// Fixed place inside its rank (across, down; both from 1), which helicopters have.
    pub spot: Option<[i32; 2]>,
    /// The vehicle or folder it is researched after, which is where the tree's arrow comes from.
    pub after: String,
    /// The game has a picture of it for its menus. The few without one never show in the game's tree.
    pub pictured: bool,
}

struct Place { nation: String, kind: String, rank: i32, column: usize, order: usize, group: String, spot: Option<[i32; 2]>, after: String, gift: bool, squadron: bool }

fn csv_line(l: &str) -> Vec<String> {
    let (mut out, mut cur, mut quoted, mut it) = (Vec::new(), String::new(), false, l.chars().peekable());
    while let Some(c) = it.next() {
        match c {
            '"' if quoted && it.peek() == Some(&'"') => { cur.push('"'); it.next(); }
            '"' => quoted = !quoted,
            ';' if !quoted => out.push(std::mem::take(&mut cur)),
            c => cur.push(c),
        }
    }
    out.push(cur);
    out
}

/// The game prefixes some names with glyphs from its own font (captured, premium and squadron marks).
pub(crate) fn clean(s: &str) -> String {
    s.chars()
        .filter(|c| !matches!(*c as u32, 0x200b..=0x200f | 0x2060 | 0x2400..=0x25ff | 0xe000..=0xf8ff | 0xfeff))
        .map(|c| if c == '\u{a0}' { ' ' } else { c })
        .collect::<String>()
        .trim()
        .to_string()
}

/// One column of the tree: vehicles, and folders of vehicles.
fn column(b: &Block, at: usize, nation: &str, kind: &str, out: &mut Vec<(String, Place)>) {
    let (mut order, mut above) = (0, String::new());
    for c in &b.blocks {
        // Nothing named: it follows the one above. An empty name: it stands on its own.
        let after = c.str("reqAir").map(str::to_lowercase).unwrap_or(above);
        above = c.name.to_lowercase();
        let mut add = |u: &Block, rank: i32, group: &str| out.push((u.name.to_lowercase(), Place {
            nation: nation.into(), kind: kind.into(), rank, column: at, order, group: group.into(), after: after.clone(),
            spot: match u.get("rankPosXY") { Some(Value::Ints(p)) => p.get(..2).map(|p| [p[0], p[1]]), _ => None },
            gift: u.get("gift").is_some() || u.get("event").is_some(), squadron: u.get("isClanVehicle").is_some(),
        }));
        match c.int("rank") {
            Some(rank) => add(c, rank, ""),
            None => c.blocks.iter().for_each(|u| if let Some(rank) = u.int("rank") { add(u, rank, &c.name) }),
        }
        order += 1;
    }
}

/// The game stores battle ratings as steps of a third, and shows them as .0, .3 and .7.
fn rating(step: i32) -> f32 {
    [0.0, 0.3, 0.7][step.rem_euclid(3) as usize] + (step.div_euclid(3) + 1) as f32
}

pub fn load(root: &Path, language: &str) -> Result<Vec<Vehicle>> {
    let open = |n: &str| -> Result<Archive> { Ok(Archive::open(&std::fs::read(root.join(n))?)?) };
    let (char, (lang, aces)) = rayon::join(|| open("char.vromfs.bin"), || rayon::join(|| open("lang.vromfs.bin"), || open("aces.vromfs.bin")));
    let (char, lang, aces) = (char?, lang?, aces?);

    let pictures = open("ui/atlases.vromfs.bin").ok();

    let csv = String::from_utf8_lossy(lang.read("lang/units.csv").unwrap_or_default()).into_owned();
    let mut lines = csv.lines();
    let head = csv_line(lines.next().unwrap_or_default());
    let col = head.iter().position(|h| h.eq_ignore_ascii_case(&format!("<{language}>"))).unwrap_or(1);
    let mut names: HashMap<String, String> = HashMap::new();
    for l in lines {
        let c = csv_line(l);
        let v = c.get(col).filter(|s| !s.is_empty()).or(c.get(1));
        if let (Some(k), Some(v)) = (c.first(), v) {
            names.insert(k.to_lowercase(), clean(v));
        }
    }

    let shop = char.blk("config/shop.blk")?;
    let costs = char.blk("config/wpcost.blk")?;
    let costs: HashMap<&str, &Block> = costs.blocks.iter().map(|b| (b.name.as_str(), b)).collect();
    let mut found: BTreeMap<String, Place> = BTreeMap::new();
    for country in &shop.blocks {
        let nation = country.name.trim_start_matches("country_").to_string();
        for kind in ["aviation", "helicopters"] {
            let mut list = Vec::new();
            for (at, b) in country.block(kind).iter().flat_map(|k| k.blocks.iter().filter(|b| b.name == "range").enumerate()) {
                column(b, at, &nation, kind, &mut list);
            }
            for (id, place) in list {
                found.entry(id).or_insert(place);
            }
        }
    }
    let list: Vec<_> = found.into_iter().collect();
    let mut out: Vec<Vehicle> = list
        .into_par_iter()
        .filter_map(|(id, p)| {
            let fm = aces.blk(&format!("gamedata/flightmodels/{id}.blk")).ok()?;
            let model = fm.str("model").unwrap_or(&id).to_lowercase();
            let name = names.get(&format!("{id}_0")).cloned().unwrap_or_else(|| id.clone());
            let short = names.get(&format!("{id}_shop")).cloned().unwrap_or_else(|| name.clone());
            let pictured = pictures.as_ref().is_none_or(|a| a.has(&format!("units/{id}.ddsx")));
            let cost = costs.get(id.as_str());
            let step = |k: &str| rating(cost.and_then(|c| c.int(k)).unwrap_or(0));
            let special = if p.squadron || cost.is_some_and(|c| c.str("researchType") == Some("clanVehicle")) { "squadron" }
                else if p.gift || cost.is_some_and(|c| c.get("gift").is_some()) { "event" }
                else if cost.is_some_and(|c| c.int("costGold").unwrap_or(0) > 0) { "premium" }
                else { "" };
            let group_name = if p.group.is_empty() { String::new() } else { names.get(&format!("shop/group/{}", p.group)).cloned().unwrap_or_else(|| short.clone()) };
            Some(Vehicle { br: ["economicRankArcade", "economicRankHistorical", "economicRankSimulation"].map(step), id, name, short, nation: p.nation, kind: p.kind, rank: p.rank, model, special, column: p.column, order: p.order, group: p.group, group_name, spot: p.spot, after: p.after, pictured })
        })
        .collect();
    out.sort_by(|a, b| (&a.nation, &a.kind, a.rank, &a.name).cmp(&(&b.nation, &b.kind, b.rank, &b.name)));
    Ok(out)
}

/// Where the pilot's eyes are: forwards, up and to the right of the model's own origin, in metres.
pub fn eye(root: &Path, vehicle: &str) -> Result<Option<[f32; 3]>> {
    let aces = Archive::open(&std::fs::read(root.join("aces.vromfs.bin"))?)?;
    let Ok(fm) = aces.blk(&format!("gamedata/flightmodels/{}.blk", vehicle.to_lowercase())) else { return Ok(None) };
    Ok(match fm.block("cockpit").and_then(|c| c.get("headPos")) { Some(Value::Reals(p)) if p.len() == 3 => Some([p[0], p[1], p[2]]), _ => None })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ratings() {
        assert_eq!([0, 1, 2, 30, 31, 38].map(rating), [1.0, 1.3, 1.7, 11.0, 11.3, 13.7]);
    }
    #[test]
    fn csv_and_glyphs() {
        assert_eq!(csv_line(r#""a";"b;c";"d ""e""""#), ["a", "b;c", "d \"e\""]);
        assert_eq!(clean("\u{2584}F-16A\u{a0}ADF"), "F-16A ADF");
    }
}
