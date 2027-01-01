//! WT Live against a small stand-in site on this machine. Nothing here goes out to the internet.
use hangar_core::{live::{Live, Query}, skins::{self, Source}};
use std::{fs, io::{Read, Write}, sync::{Arc, Mutex}, time::{Duration, Instant, SystemTime}};
use tiny_http::{Header, Response, Server};
use zip::write::SimpleFileOptions;

fn archive(files: &[(&str, &[u8])]) -> Vec<u8> {
    let mut z = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    for (n, d) in files { z.start_file(*n, SimpleFileOptions::default()).unwrap(); z.write_all(d).unwrap(); }
    z.finish().unwrap().into_inner()
}

/// The head of the feed as the site writes it, cut down to a line or two of each list.
const HEAD: &str = r#"<div class="contentFiltering"><div class="filtersHolder"></div></div>
<script>(function () {
    const filters = {"vehicleCountry":{"placeholder":"Country","variants":[{"value":"any","name":"Any"},{"value":"japan","name":"Japan","count":3},{"value":"south_africa","name":"South Africa","count":0}]},"vehicleType":{"placeholder":"Type","variants":[{"value":"any","name":"Any"},{"value":"aircraft","name":"Aircraft","count":3},{"value":"tank","name":"Tanks","count":7}]},"vehicleClass":{"placeholder":"Class","variants":[{"value":"any","name":"Any"},{"separator":true,"name":"Aircraft","dep":{"vehicleType":["aircraft"]}},{"value":"fighter","name":"Fighter","count":3,"dep":{"vehicleType":["aircraft"]}}]},"vehicle":{"placeholder":"Vehicle","variants":[{"value":"any","name":"Any"},{"separator":true,"name":"Japan","dep":{"vehicleCountry":["japan"]}},{"value":"mig_29n","name":"\u2584MiG-29N","count":54,"dep":{"vehicleCountry":["japan"],"vehicleType":["aircraft"],"vehicleClass":["fighter","jet_fighter"]}},{"value":"germ_leopard_I","name":"Leopard\u00a0I","count":7,"dep":{"vehicleCountry":["germany"],"vehicleType":["tank"],"vehicleClass":["medium_tank"]}},{"value":"bad id","name":"Nonsense","count":1}]}};
    const $head = {};
})();</script>"#;

/// Serves one feed page and one file, with ranges, and notes what was asked for.
fn site(file: Vec<u8>, post: serde_json::Value) -> (String, Arc<Mutex<Vec<String>>>) {
    let (base, log, _) = site_with_head(file, post);
    (base, log)
}

/// The same, with a head that a test can change; with none the site has trouble.
fn site_with_head(file: Vec<u8>, post: serde_json::Value) -> (String, Arc<Mutex<Vec<String>>>, Arc<Mutex<Option<String>>>) {
    let head = Arc::new(Mutex::new(Some(HEAD.to_string())));
    let says = head.clone();
    let server = Server::http("127.0.0.1:0").unwrap();
    let base = format!("http://{}", server.server_addr());
    let (log, at) = (Arc::new(Mutex::new(Vec::new())), base.clone());
    let notes = log.clone();
    std::thread::spawn(move || for mut q in server.incoming_requests() {
        let mut body = String::new();
        q.as_reader().read_to_string(&mut body).unwrap();
        let range = q.headers().iter().find(|h| h.field.equiv("Range")).map(|h| h.value.to_string());
        notes.lock().unwrap().push(format!("{} {} {}", q.url(), body, range.clone().unwrap_or_default()));
        let h = |k: &str, v: String| Header::from_bytes(k, v).unwrap();
        if q.url() == "/api/feed/get_head/" {
            let (code, text) = match says.lock().unwrap().clone() { Some(t) => (200, t), None => (500, "trouble".into()) };
            q.respond(Response::from_string(text).with_status_code(code)).unwrap();
        } else if q.url().starts_with("/api/feed") {
            let mut p = post.clone();
            p["file"]["link"] = format!("{at}/dl/abc/").into();
            let mut elsewhere = p.clone();
            elsewhere["file"]["link"] = "https://example.com/dl/abc/".into();
            q.respond(Response::from_string(serde_json::json!({ "status": "OK", "data": { "list": [p, elsewhere] } }).to_string())).unwrap();
        } else if q.url() == "/dl/abc/" {
            q.respond(Response::empty(302).with_header(h("Location", format!("{at}/cdn/file.zip")))).unwrap();
        } else if let Some(r) = range {
            let r = r.trim_start_matches("bytes=");
            let (a, b) = match r.strip_prefix('-') { Some(n) => (file.len().saturating_sub(n.parse().unwrap()), file.len()), None => { let (a, b) = r.split_once('-').unwrap(); (a.parse().unwrap(), b.parse::<usize>().unwrap() + 1) } };
            q.respond(Response::from_data(file[a..b].to_vec()).with_status_code(206).with_header(h("Content-Range", format!("bytes {a}-{}/{}", b - 1, file.len())))).unwrap();
        } else { q.respond(Response::from_data(file.clone())).unwrap() }
    });
    (base, log, head)
}

fn sample() -> serde_json::Value {
    serde_json::json!({ "id": 9, "lang_group": 7, "description": "<p>#f_4ej<br />Red one</p>", "author": { "nickname": "Ana" }, "created": 5, "likes": 2, "downloads": 3, "images": [], "file": { "name": "Red one.zip", "size": 10 } })
}
const BLK: &[u8] = b"replace_tex{\n from:t=\"f_4ej_c*\"\n to:t=\"a.dds\"\n}";
fn source() -> Source { Source { post: 7, url: "https://live.warthunder.com/post/7/en/".into(), author: "Ana".into() } }

#[test]
fn browse_look_inside_download_install() {
    // Bigger than the tail that is read first, and with noise the zip cannot shrink.
    let noise: Vec<u8> = (0..400_000u32).map(|i| (i.wrapping_mul(2654435761) >> 13) as u8).collect();
    let (base, log) = site(archive(&[("f-4ej.blk", BLK), ("a.dds", &noise), ("run.exe", b"no"), ("../../out.blk", b"no"), ("sub/readme.txt", b"hi")]), sample());
    let (data, game) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let live = Live::at(data.path(), &base);

    let f = live.feed(&Query { tags: vec!["#f_4ej".into(), "f4 ej&x=1".into()], sort: "rating".into(), ..Default::default() }).unwrap();
    assert_eq!(f.posts.len(), 1, "a file hosted elsewhere is not offered");
    assert_eq!((f.posts[0].title.as_str(), f.posts[0].author.as_str(), f.posts[0].tags[0].as_str()), ("Red one", "Ana", "f_4ej"));
    assert!(log.lock().unwrap()[0].contains("searchString=%23f_4ej+%23f4ejx1") || log.lock().unwrap()[0].contains("searchString=%23f_4ej%20%23f4ejx1"), "{:?}", log.lock().unwrap());
    let t = Instant::now();
    live.feed(&Query { sort: "created".into(), days: 7, page: 1, ..Default::default() }).unwrap();
    assert!(t.elapsed().as_millis() > 800, "two questions in a row must wait");

    let link = &f.posts[0].link;
    let c = live.contents(link).unwrap();
    assert_eq!((c.vehicles, c.files), (vec!["f-4ej".to_string()], 3));
    assert!(log.lock().unwrap().iter().filter(|l| l.contains("/cdn/")).all(|l| l.contains("bytes=")), "looking inside must not download it");
    assert!(live.contents("https://example.com/dl/abc/").is_err());

    let s = live.download(link, "Red one.zip").unwrap();
    assert_eq!((s.len(), s[0].id.as_str(), s[0].vehicles[0].as_str()), (1, "Red one", "f-4ej"));
    assert!(!data.path().join("live/skins/Red one/run.exe").exists() && !data.path().join("out.blk").exists() && !data.path().join("live/download").exists());
    assert_eq!(skins::mapping(&live.shelf(), "Red one", "f-4ej").unwrap()[0].to, "a.dds");

    // Somebody else's skin already has that name: it stays, and the new one gets a number. A second install updates that one.
    fs::create_dir_all(game.path().join("Red one")).unwrap();
    fs::write(game.path().join("Red one/mine.blk"), "mine").unwrap();
    for _ in 0..2 { assert_eq!(live.install(game.path(), &["Red one".into()], &source()).unwrap(), ["Red one_2"]) }
    assert_eq!(fs::read_to_string(game.path().join("Red one/mine.blk")).unwrap(), "mine");
    let all = skins::scan(game.path());
    assert_eq!(all.len(), 2);
    assert_eq!(all[1].source.as_ref().unwrap().author, "Ana");
    assert!(live.install(game.path(), &["../x".into()], &source()).is_err());
}

#[test]
fn a_download_without_a_skin_leaves_nothing() {
    let (base, _) = site(archive(&[("notes.txt", b"hi")]), sample());
    let data = tempfile::tempdir().unwrap();
    let live = Live::at(data.path(), &base);
    assert!(live.download(&format!("{base}/dl/abc/"), "x.zip").is_err());
    assert!(!data.path().join("live").exists());
    let (base, _) = site(b"this is not a zip".to_vec(), sample());
    let live = Live::at(data.path(), &base);
    assert!(live.download(&format!("{base}/dl/abc/"), "x.zip").unwrap_err().to_string().contains("not an archive"));
}

/// Sends a little, then a little more, for as long as somebody listens.
struct Drip(u32);
impl Read for Drip {
    fn read(&mut self, out: &mut [u8]) -> std::io::Result<usize> {
        if self.0 == 0 { return Ok(0) }
        self.0 -= 1;
        std::thread::sleep(std::time::Duration::from_millis(20));
        let n = out.len().min(8192);
        out[..n].fill(7);
        Ok(n)
    }
}

#[test]
fn stopping_and_being_offline() {
    let server = Server::http("127.0.0.1:0").unwrap();
    let base = format!("http://{}", server.server_addr());
    std::thread::spawn(move || for q in server.incoming_requests() { let _ = q.respond(Response::new(200.into(), vec![], Drip(400), Some(400 * 8192), None)); });
    let data = tempfile::tempdir().unwrap();
    let live = Arc::new(Live::at(data.path(), &base));
    let (other, link) = (live.clone(), format!("{base}/dl/abc/"));
    let t = Instant::now();
    let running = std::thread::spawn(move || other.download(&link, "x.zip").unwrap_err().to_string());
    while live.progress().done == 0 { std::thread::sleep(std::time::Duration::from_millis(10)); assert!(t.elapsed().as_secs() < 5) }
    assert!(live.download(&format!("{base}/dl/abc/"), "y.zip").unwrap_err().to_string().contains("still downloading"));
    live.cancel();
    assert_eq!(running.join().unwrap(), "Stopped.");
    assert!(t.elapsed().as_secs() < 4 && !data.path().join("live").exists());

    // Nothing listens on this port.
    let gone = Live::at(data.path(), "http://127.0.0.1:9");
    let e = gone.feed(&Query { sort: "created".into(), ..Default::default() }).unwrap_err().to_string();
    assert!(e.starts_with("WT Live: ") && e.contains("connection"), "{e}");
}

#[test]
fn the_sites_own_filters_go_with_the_feed() {
    let (base, log) = site(archive(&[("notes.txt", b"hi")]), sample());
    let data = tempfile::tempdir().unwrap();
    let live = Live::at(data.path(), &base);

    // As the page sends them, by the site's names, together with a hashtag. The game's ids have capitals now and then.
    let all = serde_json::json!({ "tags": ["camo"], "sort": "created", "vehicleCountry": "germany", "vehicleType": "tank", "vehicleClass": "medium_tank", "vehicle": "germ_leopard_I" });
    live.feed(&serde_json::from_value::<Query>(all).unwrap()).unwrap();
    let sent = log.lock().unwrap()[0].clone();
    assert!(sent.contains("searchString=%23camo&vehicleCountry=germany&vehicleType=tank&vehicleClass=medium_tank&vehicle=germ_leopard_I"), "{sent}");

    live.feed(&Query { sort: "created".into(), vehicle: "f-4ej_kai".into(), ..Default::default() }).unwrap();
    let sent = log.lock().unwrap()[1].clone();
    assert!(sent.contains("vehicle=f-4ej_kai") && !sent.contains("vehicleCountry") && !sent.contains("vehicleType"), "what is not chosen is not sent: {sent}");

    for bad in ["japan&vehicle=x", "a b", "a.b", "тип", &"x".repeat(81)] {
        assert!(live.feed(&Query { sort: "created".into(), country: bad.into(), ..Default::default() }).is_err(), "{bad}");
    }
    assert_eq!(log.lock().unwrap().len(), 2, "a filter that is not a word never reaches the site");
}

#[test]
fn filter_lists_are_slimmed_kept_for_a_day_and_outlive_trouble() {
    let (base, log, head) = site_with_head(archive(&[("notes.txt", b"hi")]), sample());
    let data = tempfile::tempdir().unwrap();
    let live = Live::at(data.path(), &base);
    let asked = || log.lock().unwrap().iter().filter(|l| l.starts_with("/api/feed/get_head/")).count();
    let age = || fs::File::options().write(true).open(data.path().join("live-filters.json")).unwrap().set_modified(SystemTime::now() - Duration::from_secs(2 * 86400)).unwrap();

    let f = live.filters().unwrap();
    assert!(log.lock().unwrap()[0].starts_with("/api/feed/get_head/ content=camouflage&sort=created&user=&period=&searchString=&page=0&featured=0&subtype=all"), "{:?}", log.lock().unwrap());
    let values = |k: &str| f[k].iter().map(|c| c.value.as_str()).collect::<Vec<_>>();
    // "Any", headings, empty choices and ids that could never be sent are left out.
    assert_eq!((values("vehicleCountry"), values("vehicleType"), values("vehicleClass"), values("vehicle")), (vec!["japan"], vec!["aircraft", "tank"], vec!["fighter"], vec!["mig_29n", "germ_leopard_I"]));
    assert_eq!((f["vehicle"][0].name.as_str(), f["vehicle"][1].name.as_str(), f["vehicle"][0].count), ("MiG-29N", "Leopard I", 54));
    assert_eq!(f["vehicle"][0].dep["vehicleClass"], ["fighter", "jet_fighter"]);

    // The feed takes its turn after it.
    let t = Instant::now();
    live.feed(&Query { sort: "created".into(), ..Default::default() }).unwrap();
    assert!(t.elapsed().as_millis() > 800, "one question a second, whatever it is");

    assert_eq!(live.filters().unwrap()["vehicle"].len(), 2);
    assert_eq!((asked(), Live::at(data.path(), &base).filters().unwrap().len(), asked()), (1, 4, 1), "a day's worth is kept, over restarts too");
    age();
    live.filters().unwrap();
    assert_eq!(asked(), 2, "a day later it asks again");

    // Trouble, then a page that has changed: the last copy serves, however old.
    for says in [None, Some("<html>a new design</html>".to_string()), Some(HEAD.replace("\"vehicleClass\":{", "\"class\":{"))] {
        *head.lock().unwrap() = says;
        age();
        assert_eq!(live.filters().unwrap()["vehicle"].len(), 2);
    }
    assert_eq!(asked(), 5);

    let fresh = tempfile::tempdir().unwrap();
    let new = Live::at(fresh.path(), &base);
    assert!(new.filters().unwrap_err().to_string().contains("filters"));
    *head.lock().unwrap() = None;
    assert!(new.filters().unwrap_err().to_string().contains("500"));
    assert!(!fresh.path().join("live-filters.json").exists());

    // A copy that cannot be read is fetched again.
    *head.lock().unwrap() = Some(HEAD.into());
    fs::write(fresh.path().join("live-filters.json"), "half a fi").unwrap();
    assert_eq!(new.filters().unwrap()["vehicle"].len(), 2);
}
