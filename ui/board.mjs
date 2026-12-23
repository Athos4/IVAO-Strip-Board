export const inbound = "PENDING INBOUNDS", outbound = "PENDING OUTBOUNDS";
export const defaults = {
  SOL: [["EVL"], ["ROULAGE", "REPOUSSAGE"], ["IFR CLAIRÉ"]],
  LOC: [["EVL"], ["VFR LOC", "DEP TRANSFERT"], ["RUNWAY"]],
  APP: [["EVL"], ["INBOUND","APPROACH","FINAL"], ["TRANSIT","DEPARTURE","OFF FREQ"]]
};

export const maxColumns = 4;
export const maxBays = 5;

export function migrateColumns(prefs) {
  let changed=false;
  for (const type of Object.keys(defaults)) {
    const old=prefs[type];
    if (!old) continue;
    const groups=[];
    const layout=[];
    const pending=["EVL",inbound,outbound];
    const home=old.findIndex(col=>col.some(name=>pending.includes(name)));
    old.forEach((col,i)=>{
      const names=col.filter(n=>!pending.includes(n));
      if (i===Math.max(home,0)) names.unshift("EVL");
      while (names.length) {
        layout.push(names.splice(0,maxBays));
        groups.push(prefs.filters?.[i] || []);
      }
    });
    while (layout.length>maxColumns) {
      const extra=layout.pop(), fixes=groups.pop();
      for (const name of extra) {
        const i=layout.findIndex(c=>c.length<maxBays);
        if (i<0) break;
        layout[i].push(name);
        groups[i]=[...new Set([...groups[i],...fixes])];
      }
    }
    if (JSON.stringify(old)!==JSON.stringify(layout)) {
      prefs.previousLayouts ??= {};
      prefs.previousLayouts[type]=old;
      prefs[type]=layout;
      if (prefs.heights) delete prefs.heights[type];
      if (type==="APP") prefs.filters=groups;
      changed=true;
    }
  }
  return changed;
}

export function highestFiled(level,route) {
  const values=[];
  for (const m of String(level ?? "").toUpperCase().matchAll(/(?:^|[ /])(?:FL?|A)?(\d{1,3})(?=$|[ /])/g)) values.push(+m[1]);
  for (const m of String(route || "").toUpperCase().matchAll(/(?:^|[ /])(?:[NK]\d{4}|M\d{3})?F(\d{3})(?=\s|$)/g)) values.push(+m[1]);
  const top=Math.max(...values);
  return top>0 ? "FL"+String(top).padStart(3,"0") : "";
}

export function parseColumns(text, ground=false) {
  const columns = text.trim().split("\n").map(line => line.split("|").map(s => s.trim().toUpperCase()));
  if (columns.length > maxColumns) throw Error("Quatre colonnes maximum par page.");
  if (columns.some(c=>c.length>maxBays)) throw Error("Cinq BAY maximum par colonne.");
  const names = columns.flat();
  if (names.includes("") || new Set(names).size !== names.length) throw Error("Chaque BAY doit avoir un nom unique et non vide.");
  if (!names.includes("EVL")) throw Error("Conservez la BAY EVL pour les arrivées et les départs.");
  if (names.includes(inbound) || names.includes(outbound)) throw Error("Les vols en attente sont regroupés dans EVL.");
  return columns;
}

export async function airportTargets(rows, airports, info) {
  const targets = [], missing = [];
  for (const airport of new Set(airports)) {
    const needed = new Set(["departure", "arrival"]);
    const matches = rows.filter(r => r.airportIds?.includes(airport) && !r.levelRestriction && !r.sectorCount && !r.pointIds?.length)
      .sort((a,b) => Number(b.positionId === airport) - Number(a.positionId === airport) || a.airportIds.length - b.airportIds.length || a.positionId.length - b.positionId.length);
    for (const {positionId:id} of matches) {
      const v = await info(id);
      if (v.included?.length || v.excluded?.length) continue;
      for (const side of needed) {
        if (v[side]?.includes(airport)) {
          targets.push({id, airport, side});
          needed.delete(side);
        }
      }
      if (!needed.size) break;
    }
    for (const side of needed) missing.push(airport + (side === "departure" ? " DEP" : " ARR"));
  }
  return {targets, missing};
}

export function flights(payload, target, airports) {
  const origin = Math.floor(Date.parse(payload.sampledAt)/60000)*60000;
  const logs = payload.rows[0].volumeAircraftLogs;
  if (!Number.isFinite(origin) || !Array.isArray(logs)) throw Error("Prévision iATFM invalide");
  return logs.flatMap(log => {
    const {callsign, departureId:departure, arrivalId:arrival, entryMinuteOffset} = log;
    if (!callsign || !Number.isFinite(entryMinuteOffset)) return [];
    if (target.side && log[target.side + "Id"] !== target.airport) return [];
    const out = target.side ? target.side === "departure" : airports.includes(departure);
    return [{
      key: JSON.stringify([log.flightKey || [callsign,departure,arrival],target.side]),
      flightKey:log.flightKey, callsign, departure, arrival, filed:log.departureTime, aircraft:log.aircraftId, route:log.route, level:log.entryFl, filedLevel:"",
      time:origin + entryMinuteOffset*60000, bay:out ? outbound : inbound,
      label:target.side ? (out ? "ETD" : "ETA") : "ENTRY"
    }];
  });
}

export function distribute(columns, traffic, moves, now, filters = []) {
  const bays = new Map(columns.flat().map(name => [name, []]));
  const printed = new Set();
  for (const s of [...traffic].sort((a,b) => a.time-b.time)) {
    const move = moves[s.key];
    if (printed.has(s.key) || (!move && s.time > now + 30*60000)) continue;
    printed.add(s.key);
    const fixes = new Set((s.route || "").toUpperCase().split(/\s+/).map(token => token.split("/")[0]));
    for (const p of s.points || []) fixes.add(p.name.toUpperCase());
    const match = filters.findIndex(group => group.some(f => fixes.has(f)));
    const previous = [inbound,outbound].includes(move?.bay) ? "EVL" : move?.bay;
    const name = bays.has(previous) ? previous : columns[match]?.find(n=>n!=="RUNWAY") || "EVL";
    if (name) bays.get(name).push(s);
  }
  for (const cards of bays.values()) cards.sort((a,b) => (moves[a.key]?.order || 0)-(moves[b.key]?.order || 0));
  return bays;
}

export function approach(r) {
  return r.terminalVolume && r.sectorCount > 0 && !r.levelRestriction &&
    !/TWR|\bTOWER\b/i.test([r.positionId,r.label,...(r.sectorIds || [])].join(" "));
}

export async function approachVolumes(rows,airport,info) {
  if (!/^[A-Z]{4}$/.test(airport || "")) return [];
  const candidates = rows.filter(r=>r.positionId.startsWith(airport) && approach(r) &&
    (!r.terminalAirportIds?.length || r.terminalAirportIds.includes(airport)));
  const checked = await Promise.all(candidates.map(async row=>{
    const {sectors} = await info(row.positionId);
    return sectors?.some(name=>/\(ES\)\s*$/i.test(name)) ? row : null;
  }));
  return checked.filter(Boolean).sort((a,b)=>a.positionId.localeCompare(b.positionId));
}

export function parseLayout(text, app, ground=false) {
  const filters = [];
  const lines = text.trim().split("\n").map(line => {
    const group = app && line.match(/^\s*\[([^\]]+)\]\s*/);
    if (app && !group && /[\[\]]/.test(line)) throw Error("Exemple de filtre : [OKIPA, BANOX] FINAL");
    const fixes = group ? group[1].toUpperCase().split(",").map(f => f.trim()) : [];
    if (fixes.some(f => !/^[A-Z0-9]+$/.test(f))) throw Error("Point de route invalide");
    filters.push(fixes);
    return group ? line.slice(group[0].length) : line;
  });
  return {layout:parseColumns(lines.join("\n"),ground),filters};
}

export function profile(data) {
  const origin = Date.parse(data.sampledAt);
  const points = data.points.filter(p => p.name && Number.isFinite(p.minuteOffset)).map(p =>
    ({name:p.name,time:origin + p.minuteOffset*60000}));
  const {flightRules,level,aircraft,route,eobt,speed} = data.flight;
  return {points,flightRules,level,aircraft,route,eobt,speed,ground:data.flight.onGround};
}

export function kind(s, airports) {
  if (s.departure && s.departure === s.arrival && airports.includes(s.departure)) return "L";
  if (s.label === "ETD" || (s.label !== "ETA" && airports.includes(s.departure))) return "D";
  return s.label === "ETA" || airports.includes(s.arrival) ? "A" : "T";
}

export function hours(type, rule) {
  if (type === "L") return ["Transfert","Contact","Décollage","Atterrissage"];
  if (type === "A") return [rule === "I" ? "4 NM" : "", "1er contact","Atterrissage","Parking"];
  if (type === "D") return [rule === "I" ? "Roulage" : "",rule === "I" ? "Mise en route" : "1er contact","Décollage","Transfert"];
  return ["Entrée","1er contact","Sortie","Transfert"];
}

export function departureClock(s) {
  const seconds = s.departureTime;
  if (Number.isInteger(seconds) && seconds >= 0 && seconds < 86400)
    return new Date(seconds*1000).toISOString().slice(11,16).replace(":","");
  for (const raw of [s.filed,s.eobt]) {
    const m = String(raw).match(/^([01]\d|2[0-3]):?([0-5]\d)Z?$/);
    if (m) return m[1]+m[2];
  }
  return "----";
}

export function routePoints(s,type) {
  // ETFMS expands procedures without tagging their legs. Keep only filed fixes.
  const filed = new Set((s.route || "").toUpperCase().split(/\s+/).map(x=>x.split("/")[0]));
  const seen = new Map();
  const fixes = (s.points || []).filter(p => filed.has(p.name.toUpperCase()) &&
    p.name !== s.departure && p.name !== s.arrival &&
    !/^(?:DCT|SID|STAR|[A-Z]{2,5}\d[A-Z])$/i.test(p.name) &&
    !/SID|STAR/i.test(p.procedure || "")).sort((a,b)=>a.time-b.time).map(p=>{
      const i = seen.get(p.name) || 0;
      seen.set(p.name,i+1);
      return {...p,key:"fix:"+p.name+":"+i};
    });
  const points=(type==="A"?fixes.slice(-4):fixes.slice(0,4)).reverse();
  const airport=type==="A"?s.arrival:type==="D"?s.departure:null;
  if (airport) {
    const estimate=(s.points || []).find(p=>p.name===airport)?.time;
    const time=estimate ?? (s.label===(type==="A"?"ETA":"ETD")?s.time:undefined);
    const endpoint={name:airport,key:"airport:"+type+":"+airport,time};
    if (type==="A") points.unshift(endpoint);
    else points.push(endpoint);
  }
  return points;
}

export function wakeCode(raw) {
  const value = String(raw || "").toUpperCase();
  return ({LIGHT:"L",MEDIUM:"M",HEAVY:"H",SUPER:"J",S:"J"})[value] || (/^[LMHJ]$/.test(value) ? value : "");
}
