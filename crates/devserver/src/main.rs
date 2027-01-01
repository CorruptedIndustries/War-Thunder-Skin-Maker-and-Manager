//! Development only: [HANGAR_LIVE=<stand-in site>] cargo run --release -p hangar-devserver -- [data dir] [game dir]
//! HANGAR_PORT and HANGAR_PAGE move the server and the page it answers to, so that two copies can run side by side.
//! POST /api/<name>?<url-encoded JSON> with an optional binary body. Loopback only, and only for the Vite dev origin.
use hangar_core::{api::{Api, Reply}, live::Live};
use std::sync::Arc;
use tiny_http::{Header, Response, Server};

fn port(name: &str, other: u16) -> u16 { std::env::var(name).ok().and_then(|v| v.parse().ok()).unwrap_or(other) }

fn unescape(s: &str) -> String {
    let (b, mut out, mut i) = (s.as_bytes(), Vec::new(), 0);
    while i < b.len() {
        match (b[i], b.get(i + 1..i + 3).and_then(|h| std::str::from_utf8(h).ok()).and_then(|h| u8::from_str_radix(h, 16).ok())) {
            (b'%', Some(v)) => { out.push(v); i += 3 }
            (c, _) => { out.push(c); i += 1 }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn main() {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let data = a.first().map(Into::into).unwrap_or_else(|| std::env::temp_dir().join("hangar-dev"));
    // Pictures saved by the checks stay with the test data.
    if std::env::var_os("HANGAR_PICTURES").is_none() { std::env::set_var("HANGAR_PICTURES", &data); }
    // HANGAR_LIVE points at a stand-in for WT Live, so that checks never ask the real site.
    let live = match std::env::var("HANGAR_LIVE") { Ok(site) => Live::at(&data, &site), Err(_) => Live::new(&data) };
    let api = Arc::new(Api::with(&data, live).expect("data folder"));
    if let Some(g) = a.get(1) { api.call("set_game", &serde_json::json!({ "path": g }), &[]).unwrap_or_else(|e| panic!("{e}")); }
    let (here, page) = (port("HANGAR_PORT", 8517), port("HANGAR_PAGE", 5197));
    let origins = Arc::new([format!("http://localhost:{page}"), format!("http://127.0.0.1:{page}")]);
    let server = Arc::new(Server::http(("127.0.0.1", here)).expect("the port is taken"));
    println!("hangar dev server on http://127.0.0.1:{here}, data in {}", data.display());
    let workers: Vec<_> = (0..8).map(|_| {
        let (server, api, origins) = (server.clone(), api.clone(), origins.clone());
        std::thread::spawn(move || while let Ok(mut q) = server.recv() {
            let origin = q.headers().iter().find(|h| h.field.equiv("Origin")).map(|h| h.value.to_string()).unwrap_or_default();
            if !origins.contains(&origin) { let _ = q.respond(Response::from_string("dev origin only").with_status_code(403)); continue }
            let h = |k: &str, v: &str| Header::from_bytes(k, v).expect("header");
            let cors = [h("Access-Control-Allow-Origin", &origin), h("Access-Control-Allow-Headers", "*"), h("Cache-Control", "no-store")];
            let url = q.url().to_string();
            let (path, query) = url.split_once('?').unwrap_or((&url, "%7B%7D"));
            let mut body = Vec::new();
            let _ = q.as_reader().read_to_end(&mut body);
            let args = serde_json::from_str(&unescape(query)).unwrap_or_default();
            let t = std::time::Instant::now();
            let r = if q.method().as_str() == "OPTIONS" { Ok(Reply::Json(true.into())) } else { api.call(path.trim_start_matches("/api/"), &args, &body) };
            let (status, kind, data) = match r {
                Ok(Reply::Json(v)) => (200, "application/json", v.to_string().into_bytes()),
                Ok(Reply::Bytes(b)) => (200, "application/octet-stream", b),
                Err(e) => (400, "text/plain; charset=utf-8", e.to_string().into_bytes()),
            };
            println!("{status} {path} {} KB in {:?}", data.len() / 1024, t.elapsed());
            let mut res = Response::from_data(data).with_status_code(status).with_header(h("Content-Type", kind));
            for c in cors { res.add_header(c) }
            let _ = q.respond(res);
        })
    }).collect();
    for w in workers { let _ = w.join(); }
}
