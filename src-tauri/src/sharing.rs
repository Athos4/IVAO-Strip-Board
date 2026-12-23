use std::{
    io,
    net::UdpSocket,
    sync::{Arc, Mutex},
    time::Duration,
};
use tauri::{AppHandle, Emitter, State};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    time::timeout,
};

type Frame = Arc<Mutex<String>>;
#[derive(Default)]
pub struct Sharing(Mutex<Option<(tauri::async_runtime::JoinHandle<()>, Frame)>>);

#[tauri::command]
pub fn publish(state: State<Sharing>, frame: String) {
    if let Some((_, data)) = &*state.0.lock().unwrap() {
        *data.lock().unwrap() = frame;
    }
}

#[tauri::command]
pub async fn share(
    app: AppHandle,
    state: State<'_, Sharing>,
    key: String,
    port: u16,
) -> Result<String, String> {
    if let Some((task, _)) = state.0.lock().unwrap().take() {
        task.abort();
    }
    if key.is_empty() {
        return Ok(String::new());
    }
    if key.len() != 32 || !key.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("Clé invalide".into());
    }
    if port == 0 {
        return Err("Port invalide".into());
    }
    let socket = UdpSocket::bind("0.0.0.0:0").map_err(|e| e.to_string())?;
    // Select the default IPv4 interface without sending a datagram.
    socket.connect("192.0.2.1:80").map_err(|e| e.to_string())?;
    let ip = socket.local_addr().map_err(|e| e.to_string())?.ip();
    let listener = TcpListener::bind((ip, port))
        .await
        .map_err(|e| e.to_string())?;
    let address = listener.local_addr().map_err(|e| e.to_string())?;
    let frame = Frame::default();
    let data = frame.clone();
    let task = tauri::async_runtime::spawn(async move {
        let mut clients = tokio::task::JoinSet::new();
        loop {
            while clients.try_join_next().is_some() {}
            let Ok((stream, _)) = listener.accept().await else {
                break;
            };
            if clients.len() >= 32 {
                continue;
            }
            let (app, key, data) = (app.clone(), key.clone(), data.clone());
            clients.spawn(async move {
                if let Ok(Ok(Some(command))) =
                    timeout(Duration::from_secs(4), serve(stream, &key, data)).await
                {
                    let _ = app.emit("remote-action", command);
                }
            });
        }
    });
    *state.0.lock().unwrap() = Some((task, frame));
    Ok(format!("http://{address}/"))
}

async fn serve(
    mut stream: TcpStream,
    key: &str,
    data: Frame,
) -> io::Result<Option<serde_json::Value>> {
    let mut buffer = [0; 8192];
    let mut size = 0;
    let mut headers = [httparse::EMPTY_HEADER; 48];
    loop {
        let n = stream.read(&mut buffer[size..]).await?;
        if n == 0 {
            return Ok(None);
        }
        size += n;
        if buffer[..size].windows(4).any(|s| s == b"\r\n\r\n") {
            break;
        }
    }
    let mut req = httparse::Request::new(&mut headers);
    if !matches!(
        req.parse(&buffer[..size]),
        Ok(httparse::Status::Complete(_))
    ) {
        return Ok(None);
    }
    let authorized = req
        .headers
        .iter()
        .any(|h| h.name.eq_ignore_ascii_case("x-board-key") && h.value == key.as_bytes());
    if authorized && req.method == Some("POST") && req.path == Some("/action") {
        let length = req
            .headers
            .iter()
            .find(|h| h.name.eq_ignore_ascii_case("content-length"))
            .and_then(|h| std::str::from_utf8(h.value).ok()?.parse::<usize>().ok())
            .unwrap_or_default();
        if !(1..=65536).contains(&length) {
            return Ok(None);
        }
        let start = buffer[..size]
            .windows(4)
            .position(|s| s == b"\r\n\r\n")
            .unwrap()
            + 4;
        let mut bytes = vec![0; length];
        let count = (size - start).min(length);
        bytes[..count].copy_from_slice(&buffer[start..start + count]);
        stream.read_exact(&mut bytes[count..]).await?;
        let Ok(action) = serde_json::from_slice::<serde_json::Value>(&bytes) else {
            return Ok(None);
        };
        if !action.is_object() {
            return Ok(None);
        }
        stream
            .write_all(b"HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n")
            .await?;
        return Ok(Some(action));
    }
    let unchanged = req
        .headers
        .iter()
        .find(|h| h.name.eq_ignore_ascii_case("x-revision"))
        .and_then(|h| std::str::from_utf8(h.value).ok()?.parse::<u64>().ok());
    let frame;
    let (status, mime, body) = match (req.method, req.path) {
        (Some("GET"), Some("/")) => ("200 OK", "text/html", include_str!("../../ui/remote.html")),
        (Some("GET"), Some("/remote.js")) => (
            "200 OK",
            "text/javascript",
            include_str!("../../ui/remote.js"),
        ),
        (Some("GET"), Some("/style.css")) => {
            ("200 OK", "text/css", include_str!("../../ui/style.css"))
        }
        (Some("GET"), Some("/frame")) if authorized => {
            frame = data.lock().unwrap().clone();
            if frame.is_empty()
                || unchanged.is_some_and(|id| frame.starts_with(&format!("{{\"id\":{id},")))
            {
                ("204 No Content", "text/plain", "")
            } else {
                ("200 OK", "application/json", frame.as_str())
            }
        }
        _ => ("403 Forbidden", "text/plain", "Accès refusé"),
    };
    let head=format!("HTTP/1.1 {status}\r\nContent-Type: {mime}; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\nContent-Security-Policy: default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'\r\n\r\n",body.len());
    stream.write_all(head.as_bytes()).await?;
    stream.write_all(body.as_bytes()).await?;
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;
    async fn request(headers: &str) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mut socket = TcpStream::connect(listener.local_addr().unwrap())
            .await
            .unwrap();
        let (stream, _) = listener.accept().await.unwrap();
        socket
            .write_all(
                format!("GET /frame HTTP/1.1\r\nHost: localhost\r\n{headers}\r\n").as_bytes(),
            )
            .await
            .unwrap();
        serve(stream, "secret", Arc::new(Mutex::new("tableau".into())))
            .await
            .unwrap();
        let mut result = String::new();
        socket.read_to_string(&mut result).await.unwrap();
        result
    }
    #[test]
    fn protected_frame() {
        tauri::async_runtime::block_on(async {
            assert!(request("").await.contains("403 Forbidden"));
            assert!(request("X-Board-Key: secret\r\n")
                .await
                .ends_with("tableau"));
        });
    }

    #[test]
    fn protected_action() {
        tauri::async_runtime::block_on(async {
            for key in ["wrong", "secret"] {
                let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
                let mut socket = TcpStream::connect(listener.local_addr().unwrap())
                    .await
                    .unwrap();
                let (stream, _) = listener.accept().await.unwrap();
                let body = r#"{"type":"click","id":13}"#;
                socket.write_all(format!("POST /action HTTP/1.1\r\nHost: localhost\r\nX-Board-Key: {key}\r\nContent-Length: {}\r\n\r\n{body}",body.len()).as_bytes()).await.unwrap();
                let action = serve(stream, "secret", Frame::default()).await.unwrap();
                let mut response = String::new();
                socket.read_to_string(&mut response).await.unwrap();
                if key == "secret" {
                    assert_eq!(action.unwrap()["id"], 13);
                    assert!(response.starts_with("HTTP/1.1 204"));
                } else {
                    assert!(action.is_none());
                    assert!(response.starts_with("HTTP/1.1 403"));
                }
            }
        });
    }
}
