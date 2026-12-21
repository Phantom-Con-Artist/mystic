use crate::services::{Bytes, BODY, ORIGINS};
use rquickjs::{Ctx, Function, TypedArray};
use std::{
    cell::RefCell,
    collections::HashMap,
    net::TcpStream,
    rc::Rc,
    sync::mpsc::{self, Receiver, SyncSender},
    time::{Duration, Instant},
};
use tungstenite::{
    client::IntoClientRequest,
    protocol::{CloseFrame, WebSocketConfig},
    Message,
};
use url::Url;
struct Event(u32, &'static str, u32, Vec<u8>);
type Pool = Rc<RefCell<HashMap<u32, SyncSender<Message>>>>;
fn run(
    id: u32,
    url: Url,
    protocols: String,
    rx: Receiver<Message>,
    tx: &SyncSender<Event>,
) -> Result<(), Box<dyn std::error::Error>> {
    let mut req = url.as_str().into_client_request()?;
    if !protocols.is_empty() {
        req.headers_mut()
            .insert("Sec-WebSocket-Protocol", protocols.parse()?);
    }
    let timeout = Duration::from_secs(12);
    let stream = url
        .socket_addrs(|| None)?
        .into_iter()
        .find_map(|addr| TcpStream::connect_timeout(&addr, timeout).ok())
        .ok_or("connect")?;
    stream.set_read_timeout(Some(timeout))?;
    stream.set_write_timeout(Some(timeout))?;
    let control = stream.try_clone()?;
    let cfg = WebSocketConfig::default()
        .max_message_size(Some(BODY))
        .max_frame_size(Some(BODY));
    let (mut ws, res) = tungstenite::client_tls_with_config(req, stream, Some(cfg), None)?;
    control.set_read_timeout(Some(Duration::from_millis(16)))?;
    let protocol = res
        .headers()
        .get("Sec-WebSocket-Protocol")
        .map(|v| v.as_bytes().to_vec())
        .unwrap_or_default();
    tx.send(Event(id, "open", 0, protocol))?;
    let mut closing = None;
    loop {
        loop {
            let msg = match rx.try_recv() {
                Ok(m) => m,
                Err(mpsc::TryRecvError::Empty) => break,
                Err(_) => return Ok(()),
            };
            let size = msg.len();
            if msg.is_close() {
                closing = Some(Instant::now());
            }
            ws.send(msg)?;
            tx.send(Event(id, "sent", size as u32, vec![]))?;
        }
        if closing.is_some_and(|t| t.elapsed() > Duration::from_secs(5)) {
            return Err("close timeout".into());
        }
        match ws.read() {
            Ok(Message::Text(s)) => tx.send(Event(id, "text", 0, s.as_bytes().to_vec()))?,
            Ok(Message::Binary(b)) => tx.send(Event(id, "binary", 0, b.to_vec()))?,
            Ok(Message::Close(frame)) => {
                let _ = ws.flush();
                let (code, reason) = frame
                    .map(|f| (u16::from(f.code), f.reason.as_bytes().to_vec()))
                    .unwrap_or((1005, vec![]));
                tx.send(Event(id, "close", code.into(), reason))?;
                return Ok(());
            }
            Ok(_) => ws.flush()?,
            Err(tungstenite::Error::Io(e))
                if matches!(
                    e.kind(),
                    std::io::ErrorKind::TimedOut | std::io::ErrorKind::WouldBlock
                ) => {}
            Err(e) => return Err(e.into()),
        }
    }
}
pub fn install(c: &Ctx) {
    let g = c.globals();
    let pool: Pool = Rc::default();
    let sockets = pool.clone();
    let (tx, rx) = mpsc::sync_channel::<Event>(16);
    g.set(
        "openSocket",
        Function::new(c.clone(), move |id: u32, raw: String, protocols: String| {
            let Ok(url) = Url::parse(&raw) else {
                return false;
            };
            if !matches!(url.scheme(), "ws" | "wss")
                || url.fragment().is_some()
                || url.password().is_some()
                || !url.username().is_empty()
                || !ORIGINS
                    .lines()
                    .any(|o| o == url.origin().ascii_serialization())
                || sockets.borrow().len() >= 8
                || sockets.borrow().contains_key(&id)
            {
                return false;
            }
            let (sender, receiver) = mpsc::sync_channel(16);
            let events = tx.clone();
            if std::thread::Builder::new()
                .name("mystic-ws".into())
                .spawn(move || {
                    if run(id, url, protocols, receiver, &events).is_err() {
                        let _ = events.send(Event(id, "close", 1006, vec![]));
                    }
                })
                .is_err()
            {
                return false;
            }
            sockets.borrow_mut().insert(id, sender);
            true
        })
        .unwrap(),
    )
    .unwrap();
    let sockets = pool.clone();
    g.set(
        "sendSocket",
        Function::new(
            c.clone(),
            move |id: u32, kind: String, code: u16, v: TypedArray<u8>| {
                let Some(bytes) = v.as_bytes() else {
                    return false;
                };
                if bytes.len() > BODY {
                    return false;
                }
                let msg = match kind.as_str() {
                    "binary" => Message::binary(bytes.to_vec()),
                    "text" => Message::text(String::from_utf8_lossy(bytes).into_owned()),
                    "close" => Message::Close(Some(CloseFrame {
                        code: code.into(),
                        reason: String::from_utf8_lossy(bytes).into_owned().into(),
                    })),
                    _ => return false,
                };
                sockets
                    .borrow()
                    .get(&id)
                    .is_some_and(|s| s.try_send(msg).is_ok())
            },
        )
        .unwrap(),
    )
    .unwrap();
    g.set(
        "socketEvents",
        Function::new(c.clone(), move || {
            rx.try_iter()
                .take(16)
                .map(|Event(id, kind, code, b)| {
                    if kind == "close" {
                        pool.borrow_mut().remove(&id);
                    }
                    rquickjs::prelude::List((id, kind, code, Bytes(b)))
                })
                .collect::<Vec<_>>()
        })
        .unwrap(),
    )
    .unwrap();
}
