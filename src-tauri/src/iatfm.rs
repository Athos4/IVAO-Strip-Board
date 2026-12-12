use serde_json::Value;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpStream,
    time::{timeout, Duration},
};

#[tauri::command]
pub async fn forecast(endpoint: String, id: String) -> Result<Value, String> {
    const SERVER: &str = "panel.multiblock.fr:25585";
    let path = match endpoint.as_str() {
        "catalogue" => "fmp/catalogue".to_owned(),
        "volume-info" | "flights" | "profile" => {
            let encoded: String = id.bytes().map(|b| format!("%{b:02X}")).collect();
            if endpoint == "profile" {
                format!("etfms/profile?callsign={encoded}")
            } else {
                format!("fmp/{endpoint}?id={encoded}")
            }
        }
        _ => return Err("Requête inconnue".into()),
    };
    timeout(Duration::from_secs(30), async {
        let mut stream = TcpStream::connect(SERVER)
            .await
            .map_err(|_| format!("iATFM indisponible sur {SERVER}"))?;
        let request = format!(
            "GET /api/{path} HTTP/1.1\r\nHost: {SERVER}\r\nConnection: close\r\n\r\n"
        );
        stream
            .write_all(request.as_bytes())
            .await
            .map_err(|e| e.to_string())?;
        let mut response = String::new();
        stream
            .take(64 * 1024 * 1024)
            .read_to_string(&mut response)
            .await
            .map_err(|e| e.to_string())?;
        let (header, body) = response
            .split_once("\r\n\r\n")
            .ok_or("Réponse iATFM invalide")?;
        match header.split_whitespace().nth(1) {
            Some("200" | "202") => serde_json::from_str(body).map_err(|e| e.to_string()),
            _ => Err(format!(
                "iATFM : {}",
                header.lines().next().unwrap_or_default()
            )),
        }
    })
    .await
    .map_err(|_| "Délai iATFM dépassé".to_string())?
}
