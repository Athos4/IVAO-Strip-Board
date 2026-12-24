import terminal from "./terminal.mjs";
import taxiMinutes,{defaultTaxi} from "./taxi.mjs";
export const inbound = "PENDING INBOUNDS", outbound = "PENDING OUTBOUNDS";
const legacyDefaults = {
  SOL: [["EVL"], ["ROULAGE", "REPOUSSAGE"], ["IFR CLAIRÉ"]],
  LOC: [["EVL"], ["VFR LOC", "DEP TRANSFERT"], ["RUNWAY"]],
  APP: [["EVL"], ["INBOUND","APPROACH","FINAL"], ["TRANSIT","DEPARTURE","OFF FREQ"]]
};

export const maxColumns = 4;
export const maxBays = 5;

export function migrateColumns(prefs) {
  let changed=false;
  for (const type of Object.keys(legacyDefaults)) {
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

export function migrateBoards(profile) {
  if (profile.boards) return profile.boards;
  const boards=[];
  function convert(item,type,name) {
    migrateColumns(item);
    const layout=(item[type] || legacyDefaults[type]).map((names,i)=>names.map((name,j)=>({
      name,type:name==="RUNWAY"?"RWY":name==="EVL"?"EVL":"Libre",
      filter:type==="APP" && !j ? (item.filters?.[i] || []).join(" ") : ""
    })));
    boards.push({name,layout,volume:type==="APP"?item.volume || "":"",heights:item.heights?.[type] || []});
  }
  for (const type of Object.keys(legacyDefaults)) {
    if (profile[type] || (type==="APP" && profile.volume)) convert(profile,type,type);
  }
  for (const item of profile.pages || []) convert(item,item.type,item.name);
  if (!boards.length) boards.push({name:"Tableau",layout:[],volume:""});
  profile.boards=boards;
  return boards;
}

export function parseFilter(text="") {
  const routes=[],points=[];
  for (const word of text.toUpperCase().split(/[,\s]+/).filter(Boolean)) {
    if (!/^[A-Z0-9]+$/.test(word)) throw Error("Filtre invalide · "+word);
    if (/^[A-Z]{4}(ARR|DEP)$/.test(word)) routes.push(word);
    else points.push(word);
  }
  return {routes,points};
}

export function validateLayout(layout) {
  if (layout.length>maxColumns) throw Error("Quatre colonnes maximum.");
  const names=new Set();
  for (const column of layout) {
    if (!column.length || column.length>maxBays) throw Error("Une à cinq BAY par colonne.");
    for (const bay of column) {
      const key=bay.name.trim().toUpperCase();
      if (!key || names.has(key)) throw Error("Chaque BAY doit avoir un nom unique et non vide.");
      names.add(key);
      parseFilter(bay.filter);
    }
  }
  return layout;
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
      fplId:log.flightPlanId ?? log.fplId,fplRevision:log.flightPlanRevision ?? log.fplRevision, flightKey:log.flightKey, callsign, departure, arrival, filed:log.departureTime, aircraft:log.aircraftId, route:log.route, level:log.entryFl, filedLevel:"",
      exitTime:Number.isFinite(log.exitMinuteOffset)?origin+log.exitMinuteOffset*60000:null,
      time:origin + entryMinuteOffset*60000, bay:out ? outbound : inbound,
      label:target.side ? (out ? "ETD" : "ETA") : "ENTRY"
    }];
  });
}

export function completedAtStartup(flight,cutoff) {
  if (flight.label==="ENTRY") {
    return Number.isFinite(flight.exitTime) && flight.exitTime<=cutoff;
  }
  const phase=String(flight.phase || "").trim().toLowerCase();
  const landed=phase==="landed" || phase==="on blocks";
  if (flight.label==="ETA") return landed;
  if (flight.label!=="ETD") return false;
  return flight.ground===false || landed || ["initial climb","en route","approach"].includes(phase) ||
    Number(flight.actualDepartureTime)>0;
}

export function distribute(columns,traffic,moves,now) {
  const rules=columns.flat().map(b=>({...b,...parseFilter(b.filter)}));
  const bays=new Map(rules.map(b=>[b.name,[]]));
  const fallback=rules.find(b=>b.type==="EVL" && !b.routes.length && !b.points.length);
  const printed=new Set();
  for (const s of [...traffic].sort((a,b)=>a.time-b.time)) {
    const move=moves[s.key];
    if (printed.has(s.key) || (!move && s.time>now+30*60000)) continue;
    printed.add(s.key);
    const fixes=new Set((s.route || "").toUpperCase().split(/\s+/).map(token=>token.split("/")[0]));
    for (const p of s.points || []) fixes.add(p.name.toUpperCase());
    const assigned=rules.find(b=>(b.routes.length || b.points.length) &&
      (!b.routes.length || b.routes.includes(s.arrival+"ARR") || b.routes.includes(s.departure+"DEP")) &&
      (!b.points.length || b.points.some(f=>fixes.has(f))));
    const previous=[inbound,outbound].includes(move?.bay) ? fallback?.name : move?.bay;
    const name=bays.has(previous)?previous:(assigned || fallback)?.name;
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

export function profile(data) {
  const origin=Date.parse(data.sampledAt);
  const {flightRules,level,aircraft,route,eobt,speed}=data.flight;
  const departure=data.flight.departure?.toUpperCase();
  const clock=/^([01]\d|2[0-3]):?([0-5]\d)Z?$/.exec(eobt);
  let takeoff,base=origin;
  if (clock && departure && data.flight.onGround===true && Number.isFinite(origin)) {
    const day=86400000;
    const utc=(Number(clock[1])*60+Number(clock[2]))*60000;
    const offBlock=Math.round((origin-utc)/day)*day+utc;
    takeoff=offBlock+(taxiMinutes[departure] ?? defaultTaxi)*60000;
    const start=data.points?.find(p=>p.name?.toUpperCase()===departure)?.minuteOffset;
    base=takeoff-(Number.isFinite(start)?start:0)*60000;
  }
  const points=(data.points || []).filter(p=>p.name).map(p=>({
    name:p.name.toUpperCase(),
    procedure:p.procedureType || p.procedure?.type || p.procedure || (p.sid?"SID":p.star?"STAR":""),
    time:Number.isFinite(p.minuteOffset) && Number.isFinite(base)?base+p.minuteOffset*60000:undefined
  }));
  return {points,takeoff,sampled:origin,sid:data.flight.sid,star:data.flight.star,flightRules,level,aircraft,route,eobt,speed,ground:data.flight.onGround,
    fplRevision:data.flight.flightPlanRevision ?? data.flight.fplRevision,
    fplId:data.flight.flightPlanId ?? data.flight.fplId ?? data.flightPlanId ?? data.fplId};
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

export function departureEstimate(s) {
  const clock=String(s.eobt || departureClock(s)).match(/^([01]\d|2[0-3]):?([0-5]\d)Z?$/);
  if (!clock || !s.departure) return s.takeoff;
  const reference=[s.sampled,s.time,s.takeoff].find(Number.isFinite) ?? Date.now();
  const utc=(Number(clock[1])*60+Number(clock[2]))*60000;
  return Math.round((reference-utc)/86400000)*86400000+utc+(taxiMinutes[s.departure] ?? defaultTaxi)*60000;
}

function terminalExtras(s,side,fix) {
  const dep=side==="sid";
  const airport=dep?s.departure:s.arrival;
  const routes=terminal[side+airport];
  if (!routes || !fix) return [];
  const tokens=new Set([s[side]?.name || s[side],...(s.route || "").toUpperCase().split(/[ /]+/)]);
  const assigned=routes.filter(([name])=>tokens.has(name));
  const runway=s[side+"Runway"];
  const options=(assigned.length?assigned:routes).filter(([,r])=>!runway || !r || r===runway)
    .map(([, ,route])=>route.split(" ")).filter(a=>a[dep?a.length-1:0]===fix)
    .map(a=>dep?a.slice(0,-1).reverse():a.slice(1));
  const common=[];
  for (const name of options[0] || []) {
    if (!options.every(a=>a[common.length]===name)) break;
    common.push({name,procedure:side.toUpperCase()});
  }
  return dep?common.reverse():common;
}

export function routePoints(s,type) {
  const raw=s.points || [];
  const fixes=raw.filter(p=>p.name!==s.departure && p.name!==s.arrival &&
    !/^(?:DCT|SID|STAR|TOC|TOD|T\/C|T\/D)$/i.test(p.name));
  const terminalFlight=type==="A" || type==="D";
  if (terminalFlight && fixes.length && fixes.length<4) {
    const sid=terminalExtras(s,"sid",fixes[0].name);
    const star=terminalExtras(s,"star",fixes.at(-1).name);
    const known=new Set(fixes.map(p=>p.name));
    fixes.unshift(...sid.filter(p=>!known.has(p.name)));
    fixes.push(...star.filter(p=>!known.has(p.name)));
  }
  const dep=raw.find(p=>p.name===s.departure)?.time;
  const takeoff=departureEstimate(s) ?? dep;
  const base=dep ?? s.takeoff ?? s.sampled;
  const shift=Number.isFinite(takeoff) && Number.isFinite(base) &&
    (type==="D" || s.ground===true || base<takeoff) ? takeoff-base : 0;
  const seen=new Map();
  const points=fixes.map(p=>{
    const i=seen.get(p.name) || 0;
    seen.set(p.name,i+1);
    return {...p,key:"fix:"+p.name+":"+i,time:Number.isFinite(p.time)?p.time+shift:undefined};
  }).reverse();
  if (terminalFlight) {
    const arrival=raw.find(p=>p.name===s.arrival)?.time;
    if (s.arrival && (type==="A" || (fixes.length && points.length<4)))
      points.unshift({name:s.arrival,key:"airport:A:"+s.arrival,time:Number.isFinite(arrival)?arrival+shift:s.label==="ETA"?s.time:undefined});
    if (s.departure && (type==="D" || points.length<5))
      points.push({name:s.departure,key:"airport:D:"+s.departure,time:takeoff});
  }
  return type==="A" ? points.slice(0,5) : points.slice(-5);
}

export function wakeCode(raw) {
  const value = String(raw || "").toUpperCase();
  return ({LIGHT:"L",MEDIUM:"M",HEAVY:"H",SUPER:"J",S:"J"})[value] || (/^[LMHJ]$/.test(value) ? value : "");
}

// A late first Whazzup response enriches the existing strip. A subsequent
// amendment starts a separate print, with its own annotations and archive.
export function planKey(history,flight,plan) {
  const slot=JSON.stringify([flight.callsign,flight.departure,flight.arrival,flight.label]);
  const before=history[slot];
  const id=plan?.fplId ?? flight.fplId;
  const revision=plan?.fplRevision ?? flight.fplRevision;
  const fields=plan ? JSON.stringify([plan.route,plan.level,plan.speed,plan.departureTime,
    plan.flightRules,plan.aircraft,plan.wake,plan.alternate,plan.remarks,plan.eet]) : undefined;
  const changed=before && (
    (id==null && before.id==null && before.source!==flight.key) ||
    (id!=null && before.id!=null && String(id)!==String(before.id)) ||
    (revision!=null && before.revision!=null && String(revision)!==String(before.revision)) ||
    (fields && before.fields && fields!==before.fields));
  const key=changed ? JSON.stringify([flight.key,id,revision,(before.generation || 0)+1]) :
    before?.key || flight.key;
  history[slot]={source:flight.key,id:id ?? before?.id,revision:revision ?? before?.revision,
    fields:fields ?? before?.fields,key,generation:(before?.generation || 0)+Number(!!changed)};
  return key;
}

export function stripLifecycle(s,type,previous,now) {
  const active=previous?.stripState==="ACT" || (type==="D"
    ? s.ground===false || s.groundSpeed>=1
    : type==="A" && Number.isFinite(s.time) && s.time<=now+300000);
  const changed=active && previous?.stripState==="EVL";
  const estimates={...previous?.estimates};
  const departure=departureEstimate(s);
  const corrected=Number.isFinite(departure) && estimates["airport:D:"+s.departure]<departure;
  for (const {key,time} of routePoints(s,type)) {
    if (Number.isFinite(time) && (changed || corrected || estimates[key]==null)) estimates[key]=time;
  }
  const flashUntil=changed ? now+5000 : previous?.flashUntil>now ? previous.flashUntil : 0;
  return {stripState:active?"ACT":"EVL",estimates,flashUntil};
}
