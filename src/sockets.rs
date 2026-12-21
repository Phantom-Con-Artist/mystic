use crate::services::{Bytes, BODY, ORIGINS};
use rquickjs::{Ctx, Function, TypedArray};
use std::{
    cell::RefCell,
    collections::HashMap,
    io::ErrorKind,
    net::TcpStream,
    rc::Rc,
    sync::mpsc::{self, Receiver, SyncSender},
    time::{Duration, Instant},
};
use tungstenite::{
    client::IntoClientRequest,
    protocol::{CloseFrame, WebSocketConfig},
    stream::MaybeTlsStream,
    Message, WebSocket,
};
use url::Url;
struct Event(u32, &'static str, u32, Vec<u8>);
type Pool = Rc<RefCell<HashMap<u32, SyncSender<Message>>>>;
const IO_TIMEOUT: Duration = Duration::from_secs(12);
const POLL_INTERVAL: Duration = Duration::from_millis(16);

// Tungstenite retains the frame on WouldBlock. Retry only the flush, so a
// partially written message cannot be sent twice or acknowledged too early.
fn write<S: std::io::Read + std::io::Write>(
    ws: &mut WebSocket<S>,
    msg: Option<Message>,
) -> tungstenite::Result<()> {
    let deadline = Instant::now() + IO_TIMEOUT;
    let mut result = match msg {
        Some(msg) => ws.send(msg),
        None => ws.flush(),
    };
    while matches!(&result, Err(tungstenite::Error::Io(e)) if e.kind() == ErrorKind::WouldBlock)
        && Instant::now() < deadline
    {
        std::thread::sleep(Duration::from_millis(4));
        result = ws.flush();
    }
    result
}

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
    let stream = url
        .socket_addrs(|| None)?
        .into_iter()
        .find_map(|addr| TcpStream::connect_timeout(&addr, IO_TIMEOUT).ok())
        .ok_or("connect")?;
    stream.set_read_timeout(Some(IO_TIMEOUT))?;
    stream.set_write_timeout(Some(IO_TIMEOUT))?;
    let cfg = WebSocketConfig::default()
        .max_message_size(Some(BODY))
        .max_frame_size(Some(BODY));
    let (mut ws, res) = tungstenite::client_tls_with_config(req, stream, Some(cfg), None)?;
    // An idle peer may be waiting for our first message. Do not block on a
    // recv timeout or depend on a cloned handle sharing timeout settings.
    let tcp = match ws.get_ref() {
        MaybeTlsStream::Plain(tcp) => tcp,
        MaybeTlsStream::Rustls(tls) => &tls.sock,
        _ => return Err("unsupported WebSocket stream".into()),
    };
    tcp.set_nonblocking(true)?;
    let protocol = res
        .headers()
        .get("Sec-WebSocket-Protocol")
        .map(|v| v.as_bytes().to_vec())
        .unwrap_or_default();
    tx.send(Event(id, "open", 0, protocol))?;
    let mut closing = None;
    let mut pending = None;
    loop {
        for msg in pending.take().into_iter().chain(rx.try_iter()) {
            let size = msg.len();
            if msg.is_close() {
                closing = Some(Instant::now());
            }
            write(&mut ws, Some(msg))?;
            tx.send(Event(id, "sent", size as u32, vec![]))?;
        }
        if closing.is_some_and(|t| t.elapsed() > Duration::from_secs(5)) {
            return Err("close timeout".into());
        }
        match ws.read() {
            Ok(Message::Text(s)) => tx.send(Event(id, "text", 0, s.as_bytes().to_vec()))?,
            Ok(Message::Binary(b)) => tx.send(Event(id, "binary", 0, b.to_vec()))?,
            Ok(Message::Close(frame)) => {
                let _ = write(&mut ws, None);
                let (code, reason) = frame
                    .map(|f| (u16::from(f.code), f.reason.as_bytes().to_vec()))
                    .unwrap_or((1005, vec![]));
                tx.send(Event(id, "close", code.into(), reason))?;
                return Ok(());
            }
            Ok(_) => write(&mut ws, None)?,
            Err(tungstenite::Error::Io(e)) if e.kind() == ErrorKind::WouldBlock => {
                // Incoming frames are polled. Outgoing work wakes us immediately.
                match rx.recv_timeout(POLL_INTERVAL) {
                    Ok(msg) => pending = Some(msg),
                    Err(mpsc::RecvTimeoutError::Timeout) => {}
                    Err(mpsc::RecvTimeoutError::Disconnected) => return Ok(()),
                }
            }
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{self, Read, Write};
    use tungstenite::protocol::Role;

    #[derive(Default)]
    struct PartialWrite {
        bytes: Vec<u8>,
        blocked: bool,
    }
    impl Read for PartialWrite {
        fn read(&mut self, _: &mut [u8]) -> io::Result<usize> {
            Err(ErrorKind::WouldBlock.into())
        }
    }
    impl Write for PartialWrite {
        fn write(&mut self, data: &[u8]) -> io::Result<usize> {
            if self.bytes.is_empty() {
                return self.bytes.write(&data[..data.len().min(2)]);
            }
            if !self.blocked {
                self.blocked = true;
                return Err(ErrorKind::WouldBlock.into());
            }
            self.bytes.write(data)
        }
        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }

    #[test]
    fn partial_frame_is_flushed_exactly_once() {
        // Server frames are unmasked, so the bytes are deterministic.
        let mut ws = WebSocket::from_raw_socket(PartialWrite::default(), Role::Server, None);
        write(&mut ws, Some(Message::text("hello"))).unwrap();
        assert!(ws.get_ref().blocked);
        assert_eq!(ws.get_ref().bytes, b"\x81\x05hello");
    }
}
