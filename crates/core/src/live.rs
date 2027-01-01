//! Skins shared on WT Live: browsing them, looking inside one before downloading it, and installing it.
//!
//! The site has no published interface, so this keeps to what its own pages do: one question at a time, never more than
//! one a second, and only when somebody asks. The author and a link to the post stay with every skin.
use crate::{catalog, export, skins::{self, Skin, Source}, user, Error, Result};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{collections::{BTreeMap, HashMap}, io::{Read, Seek, SeekFrom, Write}, path::{Path, PathBuf}, sync::{atomic::{AtomicBool, AtomicU64, Ordering::Relaxed}, Mutex}, time::{Duration, Instant}};

const SITE: &str = "https://live.warthunder.com";
/// The only places pictures are loaded from.
const PICTURES: [&str; 2] = ["https://cdn-live.warthunder.com/", "https://images-live.warthunder.com/"];
const PAGE: usize = 25;
/// What a skin is made of. Anything else in a download is left out.
const KEEP: [&str; 9] = ["blk", "dds", "tga", "png", "jpg", "jpeg", "webp", "bmp", "txt"];
const MOST_FILES: usize = 4000;
const MOST_BYTES: u64 = 6 << 30;
/// What the site can narrow the feed by, under its own names for the fields.
const FILTERS: [&str; 4] = ["vehicleCountry", "vehicleType", "vehicleClass", "vehicle"];
/// The lists to choose from only change when the game gets new vehicles.
const FRESH: Duration = Duration::from_secs(24 * 3600);

#[derive(Debug, Default, Deserialize)]
pub struct Query {
    /// Hashtags without `#`. Posts with any of them match; none means everything.
    #[serde(default)]
    pub tags: Vec<String>,
    /// `created`, `rating` or `downloads`.
    pub sort: String,
    /// Days to look back, or 0 for all time.
    #[serde(default)]
    pub days: u32,
    #[serde(default)]
    pub page: usize,
    /// The site's own filters; empty is any.
    #[serde(default, rename = "vehicleCountry")]
    pub country: String,
    #[serde(default, rename = "vehicleType")]
    pub kind: String,
    #[serde(default, rename = "vehicleClass")]
    pub class: String,
    /// The game's id of one vehicle.
    #[serde(default)]
    pub vehicle: String,
}

/// One thing a filter can be set to.
#[derive(Debug, Serialize, Deserialize)]
pub struct Choice {
    pub value: String,
    pub name: String,
    /// Posts the site files under it; 0 when it does not say.
    pub count: u64,
    /// Which choices of the other filters it is offered with.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub dep: BTreeMap<String, Vec<String>>,
}
/// By the site's name of each filter.
pub type Filters = BTreeMap<String, Vec<Choice>>;

#[derive(Debug, Serialize)]
pub struct Picture { pub url: String, pub width: u64, pub height: u64 }

#[derive(Debug, Serialize)]
pub struct Post {
    pub id: u64,
    pub url: String,
    pub title: String,
    pub text: String,
    pub tags: Vec<String>,
    pub author: String,
    pub created: u64,
    pub likes: u64,
    pub downloads: u64,
    pub pictures: Vec<Picture>,
    pub file: String,
    pub link: String,
    pub bytes: u64,
}

#[derive(Debug, Serialize)]
pub struct Feed { pub posts: Vec<Post>, pub more: bool }

/// Read from the end of the archive, without downloading it.
#[derive(Debug, Serialize)]
pub struct Contents { pub vehicles: Vec<String>, pub files: usize, pub unpacked: u64 }

#[derive(Debug, Serialize)]
pub struct Progress { pub done: u64, pub of: u64, pub unpacking: bool }

pub struct Live {
    dir: PathBuf,
    /// The last copy of the filter lists.
    lists: PathBuf,
    site: String,
    agent: ureq::Agent,
    asked: Mutex<Option<Instant>>,
    /// One download at a time.
    busy: Mutex<()>,
    done: AtomicU64,
    of: AtomicU64,
    unpacking: AtomicBool,
    stop: AtomicBool,
}

fn net(e: ureq::Error) -> Error {
    Error::Net(match e {
        ureq::Error::Timeout(_) => "no answer in time. Try again in a moment.".into(),
        ureq::Error::HostNotFound | ureq::Error::ConnectionFailed | ureq::Error::Io(_) => "could not be reached. Check your connection.".into(),
        e => e.to_string(),
    })
}

/// Post text as people wrote it: no markup, line breaks kept.
fn plain(html: &str) -> String {
    // A line break in the markup itself is only a space.
    let html = html.replace(['\r', '\n'], " ");
    let mut out = String::with_capacity(html.len());
    let mut rest = html.as_str();
    while let Some(at) = rest.find('<') {
        out.push_str(&rest[..at]);
        let Some(end) = rest[at..].find('>') else { rest = ""; break };
        let tag = rest[at + 1..at + end].to_lowercase();
        if tag.starts_with("br") || tag.starts_with("/p") || tag.starts_with("/li") || tag.starts_with("/div") { out.push('\n') }
        rest = &rest[at + end + 1..];
    }
    out.push_str(rest);
    // Twice, because the site escapes some text twice.
    let out = unescape(&unescape(&out));
    let out: String = out.chars().filter(|c| !matches!(*c as u32, 0x200b..=0x200f | 0x2060 | 0xfeff)).collect();
    let mut lines: Vec<&str> = Vec::new();
    for l in out.lines().map(str::trim) { if !(l.is_empty() && lines.last().is_none_or(|p| p.is_empty())) { lines.push(l) } }
    lines.join("\n").trim().to_string()
}

fn unescape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(at) = rest.find('&') {
        out.push_str(&rest[..at]);
        rest = &rest[at..];
        let end = rest.char_indices().take(10).find(|(_, c)| *c == ';').map(|(i, _)| i);
        let c = end.and_then(|e| match &rest[1..e] {
            "amp" => Some('&'), "lt" => Some('<'), "gt" => Some('>'), "quot" => Some('"'), "apos" => Some('\''), "nbsp" => Some(' '),
            n => n.strip_prefix('#').and_then(|n| match n.strip_prefix(['x', 'X']) { Some(h) => u32::from_str_radix(h, 16).ok(), None => n.parse().ok() }).and_then(char::from_u32),
        });
        match (c, end) {
            (Some(c), Some(e)) => { out.push(c); rest = &rest[e + 1..] }
            _ => { out.push('&'); rest = &rest[1..] }
        }
    }
    out.push_str(rest);
    out
}

/// Posts have no title of their own: the first line that says something, or the file's name.
fn title(text: &str, file: &str) -> String {
    let said = text.lines().map(|l| l.split_whitespace().filter(|w| !w.starts_with(['#', '@']) && !w.contains("://")).collect::<Vec<_>>().join(" ")).find(|l| l.chars().filter(|c| c.is_alphanumeric()).count() > 2);
    let name = file.rsplit_once('.').map_or(file, |x| x.0).replace(['_', '+'], " ");
    let s = said.unwrap_or(name);
    if s.chars().count() <= 72 { return s }
    let cut: String = s.chars().take(70).collect();
    format!("{}…", cut.rsplit_once(' ').map_or(cut.as_str(), |x| x.0).trim_end_matches([',', '.', ':', '-']))
}

fn post(v: &Value) -> Option<Post> {
    let (n, s) = (|v: &Value| v.as_u64().unwrap_or(0), |v: &Value| v.as_str().unwrap_or_default().to_string());
    let (text, file) = (plain(v["description"].as_str().unwrap_or_default()), s(&v["file"]["name"]));
    let mut tags: Vec<String> = text.split_whitespace().filter_map(|w| w.strip_prefix('#')).map(str::to_lowercase).filter(|t| !t.is_empty()).collect();
    tags.sort();
    tags.dedup();
    let group = v["lang_group"].as_u64()?;
    Some(Post {
        id: group, url: format!("{SITE}/post/{group}/en/"), title: title(&text, &file), tags, author: unescape(&s(&v["author"]["nickname"])),
        created: n(&v["created"]), likes: n(&v["likes"]), downloads: n(&v["downloads"]),
        pictures: v["images"].as_array().into_iter().flatten().filter_map(|i| Some(Picture { url: i["src"].as_str()?.into(), width: n(&i["width"]), height: n(&i["height"]) })).collect(),
        link: s(&v["file"]["link"]), bytes: n(&v["file"]["size"]), text, file,
    })
}

/// Filter values are the site's own words and the game's vehicle ids, some of which have capitals.
fn word(s: &str) -> bool { !s.is_empty() && s.len() <= 80 && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-') }

/// The lists the site's own page builds its filters from: `const filters = {...};` somewhere in its HTML. Nothing when
/// any of them is missing.
fn lists(html: &str) -> Option<Filters> {
    let rest = &html[html.find("const filters")?..];
    let v: Value = serde_json::Deserializer::from_str(&rest[rest.find('=')? + 1..]).into_iter().next()?.ok()?;
    let out: Filters = FILTERS.iter().map(|&filter| {
        let list = v[filter]["variants"].as_array().into_iter().flatten().filter_map(|c| {
            // Headings have no value, "any" is said by choosing nothing, and under a count of 0 nothing is ever found.
            let value = c["value"].as_str().filter(|s| *s != "any" && word(s))?;
            let count = c["count"].as_u64();
            if count == Some(0) { return None }
            let dep = c["dep"].as_object().into_iter().flatten().filter_map(|(k, v)| Some((k.clone(), v.as_array()?.iter().filter_map(|x| x.as_str().map(str::to_string)).collect()))).collect();
            Some(Choice { value: value.into(), name: catalog::clean(&unescape(c["name"].as_str()?)), count: count.unwrap_or(0), dep })
        });
        (filter.to_string(), list.collect())
    }).collect();
    out.values().all(|l| !l.is_empty()).then_some(out)
}

/// One path inside an archive as a safe relative path, or nothing if it should be left out.
fn inside(name: &str) -> Option<PathBuf> {
    let mut out = PathBuf::new();
    for part in name.replace('\\', "/").split('/').filter(|p| !p.is_empty() && *p != ".") {
        if part == ".." { return None }
        let clean: String = part.chars().map(|c| if c.is_control() || matches!(c, '<' | '>' | ':' | '"' | '|' | '?' | '*') { '_' } else { c }).collect();
        let clean = clean.trim_end_matches(['.', ' ']).trim_start();
        let base = clean.split('.').next().unwrap_or_default().to_uppercase();
        // Names Windows keeps for devices.
        if clean.is_empty() || ["CON", "PRN", "AUX", "NUL"].contains(&base.as_str()) || (base.len() == 4 && (base.starts_with("COM") || base.starts_with("LPT")) && base.ends_with(|c: char| c.is_ascii_digit())) { return None }
        if clean == "__MACOSX" { return None }
        out.push(clean);
    }
    let ext = out.extension()?.to_string_lossy().to_lowercase();
    KEEP.contains(&ext.as_str()).then_some(out)
}

/// A file on the site read piece by piece, which is all a zip needs to list what is in it.
struct Remote<'a> { agent: &'a ureq::Agent, url: String, len: u64, pos: u64, blocks: HashMap<u64, Vec<u8>>, asked: u32 }
const BLOCK: u64 = 1 << 16;

impl Remote<'_> {
    fn ask(agent: &ureq::Agent, url: &str, range: String) -> Result<(ureq::http::Response<ureq::Body>, u64)> {
        let r = agent.get(url).header("Range", format!("bytes={range}")).call().map_err(net)?;
        let total = r.headers().get("content-range").and_then(|h| h.to_str().ok()).and_then(|h| h.rsplit_once('/')).and_then(|x| x.1.parse().ok());
        match total { Some(t) if r.status() == 206 => Ok((r, t)), _ => Err(Error::Net("this file cannot be looked into before it is downloaded.".into())) }
    }
    fn block(&mut self, i: u64) -> std::io::Result<&[u8]> {
        if !self.blocks.contains_key(&i) {
            self.asked += 1;
            // A list this long is not a skin; stop rather than fetch the whole file in pieces.
            if self.asked > 24 { return Err(std::io::Error::other("the list of files is too long")) }
            let end = ((i + 1) * BLOCK).min(self.len) - 1;
            let (mut r, _) = Self::ask(self.agent, &self.url, format!("{}-{end}", i * BLOCK)).map_err(std::io::Error::other)?;
            let data = r.body_mut().with_config().limit(BLOCK).read_to_vec().map_err(std::io::Error::other)?;
            self.blocks.insert(i, data);
        }
        Ok(&self.blocks[&i])
    }
}
impl Read for Remote<'_> {
    fn read(&mut self, out: &mut [u8]) -> std::io::Result<usize> {
        if self.pos >= self.len || out.is_empty() { return Ok(0) }
        let (i, at) = (self.pos / BLOCK, (self.pos % BLOCK) as usize);
        let b = self.block(i)?;
        let n = out.len().min(b.len().saturating_sub(at));
        out[..n].copy_from_slice(&b[at..at + n]);
        self.pos += n as u64;
        Ok(n)
    }
}
impl Seek for Remote<'_> {
    fn seek(&mut self, to: SeekFrom) -> std::io::Result<u64> {
        let p = match to { SeekFrom::Start(p) => p as i64, SeekFrom::End(d) => self.len as i64 + d, SeekFrom::Current(d) => self.pos as i64 + d };
        self.pos = u64::try_from(p).map_err(|_| std::io::Error::other("before the start of the file"))?;
        Ok(self.pos)
    }
}

fn unreadable(e: zip::result::ZipError) -> Error { Error::User(format!("This download is not an archive this app can open ({e}). Open the post to get it by hand.")) }

impl Live {
    pub fn new(data: &Path) -> Self { Self::at(data, SITE) }

    /// `site` is somewhere else only in tests.
    pub fn at(data: &Path, site: &str) -> Self {
        use ureq::tls::{RootCerts, TlsConfig, TlsProvider};
        let agent = ureq::Agent::config_builder()
            .user_agent("skin-installer/0.1")
            .http_status_as_error(false)
            .https_only(site == SITE)
            .max_redirects(4)
            .timeout_connect(Some(Duration::from_secs(12)))
            .timeout_recv_response(Some(Duration::from_secs(25)))
            .tls_config(TlsConfig::builder().provider(TlsProvider::NativeTls).root_certs(RootCerts::PlatformVerifier).build())
            .build().into();
        let dir = data.join("live");
        // A download that was looked at but never installed.
        let _ = std::fs::remove_dir_all(&dir);
        Live { dir, lists: data.join("live-filters.json"), site: site.into(), agent, asked: Mutex::new(None), busy: Mutex::new(()), done: 0.into(), of: 0.into(), unpacking: false.into(), stop: false.into() }
    }

    /// Where the last download was unpacked. It has the same shape as `UserSkins`.
    pub fn shelf(&self) -> PathBuf { self.dir.join("skins") }

    pub fn feed(&self, q: &Query) -> Result<Feed> {
        let tags: Vec<String> = q.tags.iter().map(|t| t.trim_start_matches('#').chars().filter(|c| c.is_alphanumeric() || *c == '_').collect::<String>()).filter(|t| !t.is_empty()).take(12).map(|t| format!("#{t}")).collect();
        let sort = ["created", "rating", "downloads"].into_iter().find(|s| *s == q.sort).unwrap_or("created");
        let (page, days, tags) = (q.page.to_string(), if q.days == 0 { String::new() } else { q.days.to_string() }, tags.join(" "));
        let mut form = vec![("content", "camouflage"), ("sort", sort), ("page", page.as_str()), ("user", ""), ("featured", "0"), ("period", days.as_str()), ("searchString", tags.as_str())];
        for (name, value) in FILTERS.into_iter().zip([&q.country, &q.kind, &q.class, &q.vehicle]) {
            if value.is_empty() { continue }
            // Left out quietly, it would show everything as if it had been narrowed.
            if !word(value) { return user("WT Live has no such filter.") }
            form.push((name, value.as_str()));
        }
        let mut r = self.ask("/api/feed/get_regular/", &form)?;
        let body = r.body_mut().with_config().limit(8 << 20).read_to_vec().map_err(net)?;
        let v: Value = serde_json::from_slice(&body).map_err(|_| Error::Net("answered with something this app does not understand. The site may have changed.".into()))?;
        let list = v["data"]["list"].as_array().cloned().unwrap_or_default();
        Ok(Feed { more: list.len() >= PAGE, posts: list.iter().filter_map(post).filter(|p| self.allowed(&p.link)).collect() })
    }

    /// One question at a time and never more than one a second, whatever is being asked.
    fn ask(&self, path: &str, form: &[(&str, &str)]) -> Result<ureq::http::Response<ureq::Body>> {
        let mut last = self.asked.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(t) = *last { std::thread::sleep(Duration::from_secs(1).saturating_sub(t.elapsed())) }
        let r = self.agent.post(format!("{}{path}", self.site)).send_form(form.iter().copied());
        *last = Some(Instant::now());
        drop(last);
        let r = r.map_err(net)?;
        if r.status() != 200 { return Err(Error::Net(format!("answered with {}. Try again later.", r.status().as_u16()))) }
        Ok(r)
    }

    /// The lists to filter by, out of the head of the site's feed. Kept for a day, and the last copy serves for as long
    /// as the site does not give new ones.
    pub fn filters(&self) -> Result<Filters> {
        let kept = || std::fs::read(&self.lists).ok().and_then(|b| serde_json::from_slice::<Filters>(&b).ok());
        let fresh = std::fs::metadata(&self.lists).and_then(|m| m.modified()).is_ok_and(|t| t.elapsed().is_ok_and(|age| age < FRESH));
        if let Some(f) = fresh.then(kept).flatten() { return Ok(f) }
        match self.fetch_filters() {
            Ok(f) => { let _ = std::fs::write(&self.lists, serde_json::to_vec(&f)?); Ok(f) }
            Err(e) => kept().ok_or(e),
        }
    }

    fn fetch_filters(&self) -> Result<Filters> {
        let mut r = self.ask("/api/feed/get_head/", &[("content", "camouflage"), ("sort", "created"), ("user", ""), ("period", ""), ("searchString", ""), ("page", "0"), ("featured", "0"), ("subtype", "all")])?;
        let body = r.body_mut().with_config().limit(8 << 20).read_to_vec().map_err(net)?;
        lists(&String::from_utf8_lossy(&body)).ok_or_else(|| Error::Net("its filters could not be read. The site may have changed.".into()))
    }

    fn allowed(&self, link: &str) -> bool { link.starts_with(&format!("{}/dl/", self.site)) }

    pub fn image(&self, url: &str) -> Result<Vec<u8>> {
        if !PICTURES.iter().any(|p| url.starts_with(p)) && self.site == SITE { return user("That picture is not on WT Live.") }
        let mut r = self.agent.get(url).call().map_err(net)?;
        if r.status() != 200 { return Err(Error::Net("the picture is gone.".into())) }
        r.body_mut().with_config().limit(24 << 20).read_to_vec().map_err(net)
    }

    /// What is in an archive, from its last few kilobytes. The names of the `.blk` files are the exact vehicles.
    pub fn contents(&self, link: &str) -> Result<Contents> {
        if !self.allowed(link) { return user("That is not a WT Live download.") }
        let (mut r, len) = Remote::ask(&self.agent, link, format!("-{BLOCK}"))?;
        let url = { use ureq::ResponseExt; r.get_uri().to_string() };
        let tail = r.body_mut().with_config().limit(BLOCK).read_to_vec().map_err(net)?;
        // The tail rarely starts on a block; keep the whole blocks it covers.
        let start = len - tail.len() as u64;
        let blocks = (start.div_ceil(BLOCK)..len.div_ceil(BLOCK)).map(|i| { let a = (i * BLOCK - start) as usize; (i, tail[a..tail.len().min(a + BLOCK as usize)].to_vec()) }).collect();
        let mut z = zip::ZipArchive::new(Remote { agent: &self.agent, url, len, pos: 0, blocks, asked: 0 }).map_err(unreadable)?;
        let mut out = Contents { vehicles: vec![], files: 0, unpacked: 0 };
        for i in 0..z.len() {
            let f = z.by_index_raw(i).map_err(unreadable)?;
            let Some(p) = f.name().ok().and_then(|n| inside(&n)).filter(|_| f.is_file()) else { continue };
            out.files += 1;
            out.unpacked += f.size();
            if p.extension().is_some_and(|e| e.eq_ignore_ascii_case("blk")) { out.vehicles.push(p.file_stem().unwrap_or_default().to_string_lossy().to_lowercase()) }
        }
        out.vehicles.sort();
        out.vehicles.dedup();
        Ok(out)
    }

    pub fn progress(&self) -> Progress { Progress { done: self.done.load(Relaxed), of: self.of.load(Relaxed), unpacking: self.unpacking.load(Relaxed) } }
    pub fn cancel(&self) { self.stop.store(true, Relaxed) }
    fn stopped(&self) -> Result<()> { if self.stop.load(Relaxed) { user("Stopped.") } else { Ok(()) } }

    /// Download and unpack beside the app's own data. The game folder is not touched.
    pub fn download(&self, link: &str, name: &str) -> Result<Vec<Skin>> {
        if !self.allowed(link) { return user("That is not a WT Live download.") }
        let Ok(_one) = self.busy.try_lock() else { return user("Another skin is still downloading.") };
        self.stop.store(false, Relaxed);
        self.unpacking.store(false, Relaxed);
        self.done.store(0, Relaxed);
        self.of.store(0, Relaxed);
        if self.dir.exists() { std::fs::remove_dir_all(&self.dir)? }
        std::fs::create_dir_all(self.shelf())?;
        let r = self.fetch(link, name);
        // The archive is only needed until it is unpacked, and a failed download not at all.
        let _ = if r.is_ok() { std::fs::remove_file(self.dir.join("download")) } else { std::fs::remove_dir_all(&self.dir) };
        r
    }

    fn fetch(&self, link: &str, name: &str) -> Result<Vec<Skin>> {
        let mut r = self.agent.get(link).call().map_err(net)?;
        if r.status() != 200 { return Err(Error::Net("the file is no longer there.".into())) }
        self.of.store(r.body().content_length().unwrap_or(0), Relaxed);
        let path = self.dir.join("download");
        let (mut from, mut file) = (r.body_mut().with_config().limit(MOST_BYTES).reader(), std::fs::File::create(&path)?);
        let mut buf = vec![0u8; 1 << 18];
        loop {
            self.stopped()?;
            let n = from.read(&mut buf).map_err(|_| Error::Net("the download broke off. Try again.".into()))?;
            if n == 0 { break }
            file.write_all(&buf[..n])?;
            self.done.fetch_add(n as u64, Relaxed);
        }
        drop(file);

        self.unpacking.store(true, Relaxed);
        let mut z = zip::ZipArchive::new(std::io::BufReader::new(std::fs::File::open(&path)?)).map_err(unreadable)?;
        if z.len() > MOST_FILES { return user("This archive holds far more files than a skin does, so it was not unpacked.") }
        // Skins packed without a folder of their own get the archive's name.
        let stem = inside(&format!("{}.txt", name.rsplit_once('.').map_or(name, |x| x.0))).and_then(|p| Some(p.file_stem()?.to_string_lossy().into_owned())).unwrap_or_else(|| "Skin".into());
        let (home, mut total) = (self.shelf().join(stem), 0u64);
        for i in 0..z.len() {
            self.stopped()?;
            let mut f = z.by_index(i).map_err(unreadable)?;
            if !f.is_file() || f.is_symlink() { continue }
            let Some(p) = f.name().ok().and_then(|n| inside(&n)) else { continue };
            let to = home.join(p);
            std::fs::create_dir_all(to.parent().unwrap_or(&home))?;
            // Counted while writing: the size an archive claims cannot be trusted.
            total += std::io::copy(&mut (&mut f).take(MOST_BYTES - total + 1), &mut std::fs::File::create(&to)?).map_err(|e| Error::User(format!("The archive is damaged, or the disk is full ({e}).")))?;
            if total > MOST_BYTES { return user("This archive unpacks to far more than a skin does, so it was stopped.") }
        }
        let found: Vec<Skin> = skins::scan(&self.shelf()).into_iter().filter(|s| !s.vehicles.is_empty()).collect();
        if found.is_empty() { return user("There is no skin in this download that this app can read. Open the post to see what it is.") }
        Ok(found)
    }

    /// Copy downloaded skins into the game. Installing the same post again updates it; anything else with that name is left
    /// alone and the new one gets a number.
    pub fn install(&self, root: &Path, ids: &[String], source: &Source) -> Result<Vec<String>> {
        let Ok(_one) = self.busy.try_lock() else { return user("Another skin is still downloading.") };
        if ids.is_empty() { return user("Choose at least one.") }
        let from = ids.iter().map(|id| skins::locate(&self.shelf(), id)).collect::<Result<Vec<_>>>()?;
        let mut out = Vec::new();
        for dir in from {
            std::fs::write(dir.join(skins::SOURCE_FILE), serde_json::to_vec_pretty(source)?)?;
            let base = dir.file_name().unwrap_or_default().to_string_lossy().trim_start_matches('.').to_string();
            let same = |name: &str| std::fs::read(root.join(name).join(skins::SOURCE_FILE)).ok().and_then(|b| serde_json::from_slice::<Source>(&b).ok()).is_some_and(|s| s.post == source.post);
            let name = (1..200).map(|i| if i == 1 { base.clone() } else { format!("{base}_{i}") }).find(|n| !out.contains(n) && (!root.join(n).exists() || same(n)));
            let Some(name) = name else { return user(format!("There are too many skins called {base}.")) };
            export::put(&dir, root, &name)?;
            out.push(name);
        }
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn text_and_titles() {
        let t = plain("<p><a href=\"x\">#F_15E</a> <br />\nTom &amp;amp; Jerry&#039;s <b>jet</b>\u{200b}</p><p></p><p>second</p>");
        assert_eq!(t, "#F_15E\nTom & Jerry's jet\n\nsecond");
        assert_eq!(title(&t, "a.zip"), "Tom & Jerry's jet");
        assert_eq!(title("#only #tags", "My_skin+2.zip"), "My skin 2");
        assert_eq!(plain("a &unknown; & b <"), "a &unknown; & b");
    }
    #[test]
    fn only_skin_files_and_only_inside() {
        for bad in ["../evil.blk", "a/../../evil.dds", "a/run.exe", "nul.blk", "a/COM1.dds", "folder", "a/.blk", "__MACOSX/a.dds"] { assert_eq!(inside(bad), None, "{bad}") }
        assert_eq!(inside("C:\\x\\f_15e.blk"), Some(PathBuf::from("C_").join("x").join("f_15e.blk")));
        assert_eq!(inside("/abs/skin./a.dds"), Some(PathBuf::from("abs").join("skin").join("a.dds")));
    }
}
