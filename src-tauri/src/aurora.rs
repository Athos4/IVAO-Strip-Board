use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Emitter};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    net::TcpStream,
    time::{timeout, timeout_at, Duration, Instant},
};

#[derive(Clone, Serialize, Debug)]
pub struct Strip {
    pub callsign: String,
    pub departure: String,
    pub arrival: String,
    pub aircraft: String,
    pub route: String,
    pub level: String,
    pub altitude: Option<f64>,
    pub heading: Option<f64>,
    pub ground: Option<bool>,
    pub next: String,
    pub gates: Vec<String>,
}
#[derive(Clone, Serialize, Debug)]
#[serde(tag = "kind", content = "value", rename_all = "lowercase")]
pub enum Update {
    Upsert(Strip),
    Delete(String),
    Status(String),
    Controllers(Vec<String>),
    Station(String),
}

fn parse(line: &str) -> Option<Update> {
    if line.starts_with("#TRPOS;") {
        let parts: Vec<_> = line.split(';').collect();
        let callsign = parts.get(1)?.trim().to_uppercase();
        if callsign.is_empty() {
            return None;
        }
        return Some(Update::Upsert(Strip {
            callsign,
            ground: match parts.get(15) {
                Some(&"1") => Some(true),
                Some(&"0") => Some(false),
                _ => None,
            },
            next: parts.get(14).unwrap_or(&"").to_string(),
            gates: [18, 22]
                .iter()
                .filter_map(|&i| parts.get(i))
                .filter(|g| !g.is_empty())
                .map(|g| g.to_uppercase())
                .collect(),
            heading: parts
                .get(3)?
                .parse()
                .ok()
                .filter(|x| (0.0..=360.0).contains(x)),
            altitude: parts
                .get(4)?
                .parse()
                .ok()
                .filter(|x| (-2000.0..=100000.0).contains(x)),
            departure: String::new(),
            arrival: String::new(),
            aircraft: String::new(),
            route: String::new(),
            level: String::new(),
        }));
    }
    let json: Value = serde_json::from_str(line).ok()?;
    let fields = json.as_object()?;
    let value = |keys: &[&str]| {
        keys.iter()
            .find_map(|k| match fields.get(*k)? {
                Value::String(s) => Some(s.clone()),
                Value::Number(n) => Some(n.to_string()),
                _ => None,
            })
            .unwrap_or_default()
    };
    let callsign = value(&["callsign", "call_sign", "cs"]).to_uppercase();
    if callsign.is_empty() {
        return None;
    }
    if matches!(
        value(&["type"]).to_lowercase().as_str(),
        "delete" | "remove" | "flight_deleted"
    ) {
        return Some(Update::Delete(callsign));
    }
    Some(Update::Upsert(Strip {
        callsign,
        altitude: value(&["altitude", "altitude_ft", "altitudeFt"])
            .parse()
            .ok(),
        ground: json["onGround"].as_bool(),
        next: value(&["nextAtc"]),
        gates: vec![],
        heading: value(&["heading", "track"]).parse().ok(),
        departure: value(&["departure", "dep", "adep"]).to_uppercase(),
        arrival: value(&["arrival", "destination", "dest", "ades"]).to_uppercase(),
        aircraft: value(&["aircraft", "aircraft_type", "type_aircraft"]).to_uppercase(),
        route: value(&["route"]),
        level: value(&["level", "flight_level", "assigned_level"]).to_uppercase(),
    }))
}

#[tauri::command]
pub async fn traffic_action(
    host: String,
    port: u16,
    action: String,
    callsign: String,
    station: Option<String>,
) -> Result<(), String> {
    let cmd = match action.as_str() {
        "Assume" => "#TRAS",
        "Release" => "#TRRE",
        "Transfer" => "#TRTR",
        _ => return Err("Action inconnue".into()),
    };
    if callsign.is_empty()
        || callsign.len() > 16
        || !callsign
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-')
    {
        return Err("Indicatif invalide".into());
    }
    let mut request = format!("{cmd};{callsign}");
    if action == "Transfer" {
        let target = station.ok_or("Station manquante")?;
        if target.is_empty()
            || target.len() > 32
            || !target
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-'))
        {
            return Err("Station invalide".into());
        }
        request.push(';');
        request.push_str(&target);
    }
    timeout(Duration::from_secs(5), async {
        let mut stream = TcpStream::connect((host.as_str(), port))
            .await
            .map_err(|e| e.to_string())?;
        stream
            .write_all(format!("{request}\r\n").as_bytes())
            .await
            .map_err(|e| e.to_string())?;
        let mut lines = BufReader::new(stream).lines();
        while let Some(line) = lines.next_line().await.map_err(|e| e.to_string())? {
            if line.starts_with("#INTERCOM") {
                continue;
            }
            if line.trim_end_matches(';') == request {
                return Ok(());
            }
            return Err(format!("Aurora : {line}"));
        }
        Err("Aurora déconnecté".to_string())
    })
    .await
    .map_err(|_| "Aurora sans confirmation".to_string())?
}

pub async fn receive(app: AppHandle, session: u32, host: String, port: u16, native: bool) {
    let send = |update| app.emit("aurora", (session, update));
    let read = async {
        let stream = timeout(
            Duration::from_secs(8),
            TcpStream::connect((host.as_str(), port)),
        )
        .await??;
        let _ = send(Update::Status("Aurora connecté".into()));
        let (reader, mut writer) = stream.into_split();
        let mut reader = BufReader::new(reader);
        let mut buffer = Vec::new();
        let mut next = Instant::now();
        let mut known = std::collections::BTreeSet::<String>::new();
        let mut native = native;
        loop {
            let deadline = if native {
                next
            } else {
                Instant::now() + Duration::from_secs(3600)
            };
            match timeout_at(deadline, reader.read_until(b'\n', &mut buffer)).await {
                Err(_) => {
                    if native {
                        writer.write_all(b"#CONN\r\n#ATC\r\n#TR\r\n").await?;
                        next = Instant::now() + Duration::from_secs(5);
                    }
                    continue;
                }
                Ok(result) if result.as_ref().is_ok_and(|n| *n == 0) => break,
                Ok(result) => {
                    result?;
                }
            }
            let raw = String::from_utf8_lossy(&buffer);
            let line = raw.trim();
            if let Some(list) = line.strip_prefix("#ATC;") {
                let _ = send(Update::Controllers(
                    list.split(';').map(String::from).collect(),
                ));
            } else if let Some(station) = line.strip_prefix("#CONN;") {
                let _ = send(Update::Station(
                    station.split(';').next().unwrap_or_default().into(),
                ));
            } else if line.starts_with("#TR;") || line == "#TR" {
                native = true;
                let current: std::collections::BTreeSet<_> = line
                    .split(';')
                    .skip(1)
                    .filter(|s| {
                        !s.is_empty() && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
                    })
                    .map(str::to_uppercase)
                    .collect();
                for id in known.difference(&current) {
                    let _ = send(Update::Delete(id.clone()));
                }
                for id in &current {
                    writer
                        .write_all(format!("#TRPOS;{id}\r\n").as_bytes())
                        .await?;
                }
                known = current;
            } else if let Some(update) = parse(line) {
                let _ = send(update);
            }
            buffer.clear();
        }
        Ok::<(), std::io::Error>(())
    };
    let status = match read.await {
        Ok(()) => "Aurora déconnecté".into(),
        Err(e) => format!("Hors ligne — {e}"),
    };
    let _ = send(Update::Status(status));
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn native_track() {
        let Some(Update::Upsert(s)) = parse("#TRPOS;AFR1;0;198.3;5020;190;48;2;") else {
            panic!()
        };
        assert_eq!(s.altitude, Some(5020.0));
        assert_eq!(s.heading, Some(198.3));
    }
    #[test]
    fn protocol() {
        let Some(Update::Upsert(s)) =
            parse(r#"{"cs":"afr1","adep":"lfpg","ades":"lfpo","flight_level":120}"#)
        else {
            panic!()
        };
        assert_eq!(
            (
                s.callsign.as_str(),
                s.departure.as_str(),
                s.arrival.as_str(),
                s.level.as_str()
            ),
            ("AFR1", "LFPG", "LFPO", "120")
        );
        assert!(
            matches!(parse(r#"{"type":"delete","call_sign":"afr1"}"#),Some(Update::Delete(s)) if s=="AFR1")
        );
        assert!(parse("[]").is_none() && parse("invalid").is_none());
    }
}

#[cfg(test)]
mod action_tests {
    #[test]
    fn simulated_aurora() {
        use std::{
            io::{BufRead, BufReader, Write},
            net::TcpListener,
        };
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = std::thread::spawn(move || {
            for expected in [
                "#TRAS;TEST1",
                "#TRRE;TEST1",
                "#TRTR;TEST1;LFFF_CTR",
                "#TRTR;TEST1;LFPG_APP",
            ] {
                let (mut socket, _) = listener.accept().unwrap();
                let mut line = String::new();
                BufReader::new(&socket).read_line(&mut line).unwrap();
                assert_eq!(line, format!("{expected}\r\n"));
                if expected.ends_with("LFPG_APP") {
                    line = "ERROR\r\n".into();
                }
                socket.write_all(line.as_bytes()).unwrap();
            }
        });
        for action in ["Assume", "Release"] {
            tauri::async_runtime::block_on(super::traffic_action(
                "127.0.0.1".into(),
                port,
                action.into(),
                "TEST1".into(),
                None,
            ))
            .unwrap();
        }
        for station in ["LFFF_CTR", "LFPG_APP"] {
            let result = tauri::async_runtime::block_on(super::traffic_action(
                "127.0.0.1".into(),
                port,
                "Transfer".into(),
                "TEST1".into(),
                Some(station.into()),
            ));
            assert_eq!(result.is_ok(), station == "LFFF_CTR");
        }
        server.join().unwrap();
    }
}
