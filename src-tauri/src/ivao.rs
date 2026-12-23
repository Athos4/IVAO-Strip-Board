use serde_json::{json, Value};
use std::time::Duration;

fn client() -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(20))
        .redirects(0)
        .build()
}

fn squawk(value: &Value) -> Option<String> {
    let code = value
        .as_str()
        .map(String::from)
        .or_else(|| value.as_u64().map(|n| n.to_string()))?;
    (!code.is_empty() && code.len() <= 4 && code.bytes().all(|c| matches!(c, b'0'..=b'7')))
        .then(|| format!("{code:0>4}"))
}

#[tauri::command]
pub async fn ivao_plans() -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let data: Value = client()
            .get("https://api.ivao.aero/v2/tracker/whazzup")
            .call()
            .map_err(|e| e.to_string())?
            .into_json()
            .map_err(|e| e.to_string())?;
        let pilots = data["clients"]["pilots"]
            .as_array()
            .ok_or("Flux IVAO invalide".to_string())?;
        let mut result = serde_json::Map::new();
        for pilot in pilots {
            let Some(id) = pilot["callsign"].as_str() else {
                continue;
            };
            let f = &pilot["flightPlan"];
            if !f.is_object() {
                continue;
            }
            result.insert(id.to_uppercase(),json!({
                "fplRevision":f["revision"],"alternate":f["alternativeId"],"remarks":f["remarks"],"eet":f["eet"],
                "fplId":f.get("id").filter(|v|!v.is_null()).or_else(||f.get("flightPlanId")).or_else(||pilot.get("flightPlanId")),
                "departure":f["departureId"],"arrival":f["arrivalId"],
                "wake":f["aircraft"]["wakeTurbulence"],"departureTime":f["departureTime"],
                "flightRules":f["flightRules"],"route":f["route"],"aircraft":f["aircraftId"],
                "phase":pilot["lastTrack"]["state"],"actualDepartureTime":f["actualDepartureTime"],
                "groundSpeed":pilot["lastTrack"]["groundSpeed"],"ground":pilot["lastTrack"]["onGround"],"level":f["level"],"speed":f["speed"],"heading":pilot["lastTrack"]["heading"],"military":f["flightType"]=="M","code":squawk(&pilot["lastTrack"]["transponder"])
            }));
        }
        let mut stations = Vec::new();
        if let Some(atcs)=data["clients"]["atcs"].as_array() {
            for atc in atcs {
                if atc["callsign"].is_string() {
                    stations.push(json!({"id":atc["callsign"],"lines":atc["atis"]["lines"].as_array().cloned().unwrap_or_default(),"revision":atc["atis"]["revision"],"frequency":atc["atcSession"]["frequency"]}));
                }
            }
        }
        Ok(json!({"plans":result,"stations":stations}))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn request_ssr(
    airport: String,
    origin: String,
    destination: String,
    rules: String,
    military: bool,
) -> Result<String, String> {
    if ![&airport, &origin, &destination]
        .iter()
        .all(|id| id.len() == 4 && id.bytes().all(|b| b.is_ascii_uppercase()))
    {
        return Err("Codes OACI requis pour la demande SSR".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let url=format!("https://api.ivao.aero/v2/airports/{airport}/squawks/generate");
        let req=client().post(&url);
        let req=if let Ok(token)=std::env::var("IVAO_ACCESS_TOKEN"){
            req.set("Authorization",&format!("Bearer {token}"))
        }else if let Ok(key)=std::env::var("IVAO_API_KEY"){
            req.set("apiKey",&key)
        }else{return Err("SSR : configurez IVAO_API_KEY ou IVAO_ACCESS_TOKEN puis relancez. Clic droit pour saisir.".to_string())};
        let mut body=json!({"originIcao":origin,"destinationIcao":destination,"military":military});
        if matches!(rules.as_str(),"I"|"V"|"Y"|"Z"){body["flightRules"]=json!(rules)}
        let response:Value=req.send_json(body).map_err(|e| match e {
            ureq::Error::Status(status,_)=>format!("SSR IVAO · HTTP {status}"),
            _=>"SSR IVAO indisponible".to_string()
        })?.into_json().map_err(|_|"Réponse SSR invalide".to_string())?;
        squawk(&response["code"]).ok_or("Code SSR IVAO invalide".into())
    }).await.map_err(|e|e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore = "Requires public IVAO tracker"]
    fn tracker_live() {
        let plans = tauri::async_runtime::block_on(ivao_plans()).unwrap();
        assert!(plans["plans"]
            .as_object()
            .unwrap()
            .values()
            .any(|f| f["departureTime"].is_number()
                && f["wake"].is_string()
                && f["code"].is_string()));
    }
    #[test]
    fn ssr_format() {
        assert_eq!(squawk(&json!(71)).as_deref(), Some("0071"));
        assert_eq!(squawk(&json!("0234")).as_deref(), Some("0234"));
        assert_eq!(squawk(&json!("9876")), None);
    }
}
