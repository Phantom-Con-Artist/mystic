// Only trusted installed bundles run here. The origin list is compiled into the app.
use rquickjs::{Ctx, Function};
use std::{
    cell::{Cell, RefCell},
    collections::HashMap,
    io::{Read, Write},
    path::PathBuf,
    rc::Rc,
    sync::mpsc,
    time::Duration,
};
use url::Url;

const PROFILE: &str = include_str!("../dist/app-id");
pub(crate) const ORIGINS: &str = include_str!("../dist/origins");
const STORAGE: usize = 5 * 1024 * 1024;
pub(crate) const BODY: usize = 4 * 1024 * 1024;
fn profile() -> Option<PathBuf> {
    let root = std::env::var_os("MYSTIC_DATA_DIR")
        .map(PathBuf::from)
        .or_else(|| {
            if std::env::args().nth(1).as_deref() == Some("--snapshot") {
                None
            } else {
                dirs::data_local_dir().map(|p| p.join("Mystic"))
            }
        })?;
    Some(root.join(PROFILE).join("storage.json"))
}
fn store(path: &Option<PathBuf>, data: String, limit: usize) -> bool {
    if data.len() > limit {
        return false;
    }
    let Some(path) = path else { return true };
    let save = || -> std::io::Result<()> {
        let dir = path.parent().unwrap();
        std::fs::create_dir_all(dir)?;
        let mut tmp = tempfile::NamedTempFile::new_in(dir)?;
        tmp.write_all(data.as_bytes())?;
        tmp.as_file().sync_all()?;
        tmp.persist(path)?;
        Ok(())
    };
    save().is_ok()
}
fn split_url(raw: String, base: String) -> Vec<String> {
    let Ok(u) = Url::options()
        .base_url(Url::parse(&base).ok().as_ref())
        .parse(&raw)
    else {
        return vec![];
    };
    let host = u.host().map(|h| h.to_string()).unwrap_or_default();
    let port = u.port().map(|p| p.to_string()).unwrap_or_default();
    vec![
        u.to_string(),
        u.origin().ascii_serialization(),
        format!("{}:", u.scheme()),
        host,
        port,
        u.path().into(),
        u.query().map(|q| format!("?{q}")).unwrap_or_default(),
        u.fragment().map(|h| format!("#{h}")).unwrap_or_default(),
    ]
}
pub(crate) struct Bytes(pub Vec<u8>);
impl<'js> rquickjs::IntoJs<'js> for Bytes {
    fn into_js(self, c: &Ctx<'js>) -> rquickjs::Result<rquickjs::Value<'js>> {
        rquickjs::TypedArray::new(c.clone(), self.0)?.into_js(c)
    }
}
type Reply = (u16, Vec<String>, Vec<u8>);
fn send(
    agent: &ureq::Agent,
    method: String,
    url: Url,
    headers: HashMap<String, String>,
    data: Vec<u8>,
) -> Result<Reply, String> {
    let mut req = ureq::http::Request::builder()
        .method(method.as_str())
        .uri(url.as_str());
    for (k, v) in headers {
        if matches!(
            k.to_ascii_lowercase().as_str(),
            "host"
                | "connection"
                | "content-length"
                | "transfer-encoding"
                | "proxy-authorization"
                | "upgrade"
        ) {
            return Err(format!("Unsupported header {k}"));
        }
        req = req.header(k, v)
    }
    let req = req.body(data).map_err(|e| e.to_string())?;
    let mut res = agent.run(req).map_err(|e| e.to_string())?;
    let mut reply = Vec::new();
    for (k, v) in res.headers() {
        if let Ok(v) = v.to_str() {
            reply.extend([k.to_string(), v.to_owned()])
        }
    }
    let mut buf = Vec::new();
    res.body_mut()
        .as_reader()
        .take((BODY + 1) as u64)
        .read_to_end(&mut buf)
        .map_err(|e| e.to_string())?;
    if buf.len() > BODY {
        return Err("Response exceeds 4 MiB".into());
    }
    Ok((res.status().as_u16(), reply, buf))
}
pub fn install(c: &Ctx) {
    let g = c.globals();
    let path = profile();
    let db = path.as_ref().map(|p| p.with_file_name("indexeddb.json"));
    let initial_db = db
        .as_ref()
        .map(|p| match std::fs::read_to_string(p) {
            Ok(v) => v,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => "[]".into(),
            Err(_) => String::new(),
        })
        .unwrap_or_else(|| "[]".into());
    g.set("databaseInitial", initial_db).unwrap();
    g.set(
        "commitDatabase",
        Function::new(c.clone(), move |s: String| store(&db, s, 32 * 1024 * 1024)).unwrap(),
    )
    .unwrap();
    g.set(
        "utf8Bytes",
        Function::new(c.clone(), |s: String| Bytes(s.into_bytes())).unwrap(),
    )
    .unwrap();
    g.set(
        "utf8String",
        Function::new(c.clone(), |v: rquickjs::TypedArray<u8>| {
            String::from_utf8_lossy(v.as_bytes().unwrap_or_default()).into_owned()
        })
        .unwrap(),
    )
    .unwrap();
    let initial = path
        .as_ref()
        .and_then(|p| std::fs::read_to_string(p).ok())
        .unwrap_or_else(|| "[]".into());
    g.set("storageInitial", initial).unwrap();
    g.set(
        "saveStorage",
        Function::new(c.clone(), move |s: String| store(&path, s, STORAGE)).unwrap(),
    )
    .unwrap();
    g.set("resolveURL", Function::new(c.clone(), split_url).unwrap())
        .unwrap();
    g.set(
        "formEncode",
        Function::new(c.clone(), |s: String| {
            url::form_urlencoded::byte_serialize(s.as_bytes()).collect::<String>()
        })
        .unwrap(),
    )
    .unwrap();
    g.set(
        "formDecode",
        Function::new(c.clone(), |s: String| {
            url::form_urlencoded::parse(s.as_bytes())
                .flat_map(|(a, b)| [a.into_owned(), b.into_owned()])
                .collect::<Vec<_>>()
        })
        .unwrap(),
    )
    .unwrap();
    let (tx, rx) = mpsc::channel::<(u32, Reply)>();
    let rx = RefCell::new(rx);
    let active = Rc::new(Cell::new(0usize));
    let counter = active.clone();
    g.set(
        "takeReplies",
        Function::new(c.clone(), move || {
            let results = rx
                .borrow()
                .try_iter()
                .map(|(id, (status, headers, body))| {
                    rquickjs::prelude::List((id, status, Bytes(body), headers))
                })
                .collect::<Vec<_>>();
            counter.set(counter.get().saturating_sub(results.len()));
            results
        })
        .unwrap(),
    )
    .unwrap();
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .http_status_as_error(false)
        .max_redirects(0)
        .timeout_global(Some(Duration::from_secs(15)))
        .build()
        .into();
    g.set(
        "beginRequest",
        Function::new(
            c.clone(),
            move |id: u32,
                  raw: String,
                  method: String,
                  headers: HashMap<String, String>,
                  body: rquickjs::TypedArray<u8>| {
                let Ok(mut url) = Url::parse(&raw) else {
                    return "Invalid URL";
                };
                url.set_fragment(None);
                if !matches!(url.scheme(), "http" | "https")
                    || !url.username().is_empty()
                    || url.password().is_some()
                    || !ORIGINS
                        .lines()
                        .any(|o| o == url.origin().ascii_serialization())
                {
                    return "Origin not enabled in the Mystic build";
                }
                if !matches!(
                    method.as_str(),
                    "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD" | "OPTIONS"
                ) {
                    return "Unsupported method";
                }
                let Some(body) = body.as_bytes() else {
                    return "Detached buffer";
                };
                if body.len() > BODY {
                    return "Request exceeds 4 MiB";
                }
                if active.get() >= 8 {
                    return "Too many concurrent requests";
                }
                let body = body.to_vec();
                let tx = tx.clone();
                let agent = agent.clone();
                let result = std::thread::Builder::new()
                    .name("mystic-http".into())
                    .spawn(move || {
                        let response = send(&agent, method, url, headers, body)
                            .unwrap_or_else(|e| (0, vec![], e.into_bytes()));
                        let _ = tx.send((id, response));
                    });
                if result.is_err() {
                    return "Could not start HTTP worker";
                }
                active.set(active.get() + 1);
                ""
            },
        )
        .unwrap(),
    )
    .unwrap();
}
