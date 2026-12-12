use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Emitter};
use tokio::{
    io::{AsyncBufReadExt, BufReader},
    net::TcpStream,
    time::{timeout, Duration},
};

#[derive(Clone, Serialize, Debug)]
pub struct Strip {
    pub callsign: String,
    pub departure: String,
    pub arrival: String,
    pub aircraft: String,
    pub route: String,
    pub level: String,
}
#[derive(Clone, Serialize, Debug)]
#[serde(tag = "kind", content = "value", rename_all = "lowercase")]
pub enum Update {
    Upsert(Strip),
    Delete(String),
    Status(String),
}

fn parse(line: &str) -> Option<Update> {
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
        departure: value(&["departure", "dep", "adep"]).to_uppercase(),
        arrival: value(&["arrival", "destination", "dest", "ades"]).to_uppercase(),
        aircraft: value(&["aircraft", "aircraft_type", "type_aircraft"]).to_uppercase(),
        route: value(&["route"]),
        level: value(&["level", "flight_level", "assigned_level"]).to_uppercase(),
    }))
}

pub async fn receive(app: AppHandle, session: u32, host: String, port: u16) {
    let send = |update| app.emit("aurora", (session, update));
    let read = async {
        let stream = timeout(
            Duration::from_secs(8),
            TcpStream::connect((host.as_str(), port)),
        )
        .await??;
        let _ = send(Update::Status("Aurora connecté".into()));
        let mut lines = BufReader::new(stream).lines();
        while let Some(line) = lines.next_line().await? {
            if let Some(update) = parse(&line) {
                let _ = send(update);
            }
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
