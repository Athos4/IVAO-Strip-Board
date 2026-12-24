import {editHand} from "./hand.mjs";
import {setupSharing} from "./sharing.mjs";
import {editor,resizeColumn} from "./editor.mjs";
import {formatFrequency,encodeAltitude,syncClearances,departureSids,adjacent,resetClearance,stationFor,aerodrome,assignClearance,reached} from "./clearances.mjs";
import {draw} from "./strip.mjs";
import {kind,stripLifecycle,completedAtStartup,planKey,migrateBoards, approachVolumes, profile, airportTargets, flights, distribute, inbound, outbound} from "./board.mjs";

const {invoke} = window.__TAURI__.core;
const {listen} = window.__TAURI__.event;
const el = id => document.getElementById(id);
const notify = error => { el("notice").textContent = String(error); };
const position = () => settings.positions.find(p => p.name === settings.selected_position);
const prefs = JSON.parse(localStorage.getItem("board-v2") || "{}");
const save = () => localStorage.setItem("board-v2", JSON.stringify(prefs));
const utc = ms => new Date(ms).toISOString().slice(11,19);
const aurora = new Map(), demos = new Map();
let settings, session = 0, predictions = [], catalogue, targets, revision = 0;
let dragging, timer, lastView;
let page;
let pages, airportPrefs, resizing=false, retry, followed="";

const airports = prefs.airports ??= {};
function activate(code) {
  settings.selected_position=code;
  airportPrefs=airports[code] ??= {pages:[]};
  pages=migrateBoards(airportPrefs);
  document.querySelectorAll("nav [data-page]").forEach(b=>b.remove());
  el("archivePage").options.length=1;
  pages.forEach(addTab);
  refreshPositions();
  const selected=pages.find(p=>p.name===airportPrefs.last);
  openPage(selected || pages[0]);
}
function initProfiles() {
  const codes=[...new Set([...settings.positions.flatMap(p=>p.airports),...Object.keys(airports)].filter(a=>/^[A-Z]{4}$/.test(a)))];
  if (!codes.length) codes.push("LFPG");
  const initial=position()?.airports[0];
  for (const code of codes) {
    if (airports[code]) continue;
    const items=structuredClone((prefs.pages || []).filter(item=>settings.positions.some(p=>p.name===item.position && p.airports.includes(code))));
    airports[code]=structuredClone({pages:items,SOL:prefs.SOL,LOC:prefs.LOC,APP:prefs.APP,filters:prefs.filters,volume:prefs.volume});
  }
  settings.positions=codes.map(name=>({name,airports:[name]}));
  activate(codes.includes(prefs.active)?prefs.active:codes.includes(initial)?initial:codes[0]);
}
function followStation(station) {
  const id=station.trim().toUpperCase();
  if (!id) {followed="";return;}
  if (id===followed || document.querySelector("dialog[open],.choices:popover-open") || resizing || dragging || document.activeElement?.classList.contains("coord")) return;
  followed=id;
  const code=settings.positions.find(p=>airports[p.name].alias===id)?.name || id.split("_")[0];
  if (!airports[code] && /^[A-Z]{4}_(?:[A-Z0-9]+_)*(?:DEL|GND|TWR|APP|DEP|ATIS)$/.test(id)) {
    settings.positions.push({name:code,airports:[code]});
    airports[code]={pages:[]};
  }
  if (code!==settings.selected_position && settings.positions.some(p=>p.name===code)) activate(code);
}
function connectionStatus(message) {
  clearTimeout(retry);
  const online=message==="Aurora connecté";
  el("status").textContent=message;
  el("connect").classList.toggle("online",online);
  el("connect").title=message+" · Relancer";
  if (!online) {
    aurora.clear();controllers=[];ownStation="";followed="";
    retry=setTimeout(connect,5000);
  }
}
function connect() {
  connectionStatus("Connexion…");
  clearTimeout(retry);
  const source=++session;
  invoke("connect",{session:source})
    .catch(error=>{if(source===session) connectionStatus(String(error));});
}
const pageName = () => page.name;
const scope = () => JSON.stringify([pageName(),position().name,page.volume || false,
  ...(controlled()===position().name?[]:[controlled()])]);
const moves = () => prefs[scope()] ??= {};
const columns = () => page.layout;

let stations = [], controllers = [], ownStation="";
const pendingActions = new Set();
async function trafficAction(s,action,target,records) {
  if (s.label==="SIM") return notify("Trafic simulé");
  if (pendingActions.has(s.callsign)) return;
  pendingActions.add(s.callsign);
  const id=snapshotId(s.key);
  try {
    await invoke("traffic_action",{action,callsign:s.callsign,station:target?.id ?? null});
    if (target) {
      const transfer={freq:target.frequency,station:target.id,Transfert:utc(Date.now()).slice(0,5).replace(":","")};
      Object.assign(records[s.key] ??= {},transfer);
      const snapshot=snapshots.get(id);
      if (snapshot) Object.assign(snapshot.notes,transfer);
      save();
      persistSession();
      lastView=null;
      render();
    }
    notify(s.callsign+" · "+action+" confirmé par Aurora");
  } catch (error) { notify(error); }
  finally {pendingActions.delete(s.callsign);}
}
function controlled() {
  return page?.airport || settings.selected_position;
}
function transition(airport) {
  const live=stationFor(airport,stations);
  return live.ta ? live : {...live,...prefs.transitions?.[airport]};
}
let plans = {}, lastPlans = 0, loadingPlans;
function refreshPlans() {
  if (loadingPlans) return loadingPlans;
  if (Date.now()-lastPlans < 30000) return;
  loadingPlans=fetchPlans().finally(()=>{loadingPlans=null;});
  return loadingPlans;
}
async function fetchPlans() {
  try {
    const data = await invoke("ivao_plans");
    plans = data.plans;
    stations = data.stations;
    lastPlans = Date.now();
    el("ivao").textContent = "";
    render();
  } catch { stations = []; el("ivao").textContent = "Flux IVAO indisponible"; }

}
const pendingSSR = new Set();
async function requestSSR(s,rules,update) {
  if (pendingSSR.has(s.callsign)) return;
  if (s.label === "SIM") return notify("SSR simulé · clic droit pour saisir");
  pendingSSR.add(s.callsign);
  notify("Demande SSR · "+s.callsign);
  try {
    const airport = controlled() || s.departure;
    const code = await invoke("request_ssr",{airport,origin:s.departure,destination:s.arrival,
      rules:rules === "S" ? "V" : rules,military:Boolean(s.military)});
    update("code",code);
    notify(s.callsign+" · SSR "+code);
  } catch (error) { notify(error); }
  finally { pendingSSR.delete(s.callsign); }
}
const profiles = new Map();
const annotations = () => (prefs.notes ??= {})[scope()] ??= {};
async function enrich(token,get,rows=predictions) {
  const queue = [...new Set(rows.filter(s=>s.time <= Date.now()+31*60000).map(s=>s.callsign))]
    .filter(id => !profiles.has(id) || Date.now()-profiles.get(id).loaded > 60000);
  let failed = 0;
  async function worker() {
    while (queue.length && token === revision) {
      const id = queue.shift();
      try {
        const data = await get("profile",id);
        profiles.set(id,{...profile(data),loaded:Date.now(),departure:data.flight.departure,arrival:data.flight.arrival});
      } catch { failed++; }
    }
  }
  await Promise.all([worker(),worker(),worker()]);
  if (token !== revision) return;
  if (failed) el("feed").textContent += " · Profils indisponibles "+failed;
  render();
}

// Queue simultaneous arrivals without blocking the board or cutting off a sound.
let soundQueue = Promise.resolve(), pageGeneration=0;
const initialSources=new Set();
const archiveKey = "strip-session";
const planHistory=JSON.parse(sessionStorage.getItem("strip-plans") || "{}");
const loadedSources=new Set();
const snapshots = new Map(JSON.parse(sessionStorage.getItem(archiveKey) || "[]"));
const snapshotId = key => JSON.stringify([scope(),key]);
let available = new Set();

function persistSession() {
  try { sessionStorage.setItem("strip-plans",JSON.stringify(planHistory)); sessionStorage.setItem(archiveKey,JSON.stringify([...snapshots])); }
  catch { notify("Stockage de session plein · archives conservées en mémoire"); }
}

function discardAtStartup(s) {
  const id=snapshotId(s.key);
  const previous=snapshots.get(id);
  if (previous?.restored || previous?.discarded) return;
  if (previous) {
    previous.discarded=s.startup;
    return;
  }
  snapshots.set(id,{
    flight:{...s,airport:controlled(),transition:transition(controlled()),volume:page.volume,appOnly:page.appOnly,printed:s.startup},
    notes:{...annotations()[s.key]},airports:[controlled()],context:scope(),
    bay:s.label==="ENTRY"?"Volume quitté":s.label==="ETA"?"Déjà posé":"Déjà parti",
    printed:s.startup,discarded:s.startup
  });
}

function browseArchive() {
  const query = el("findStrip").value.trim().toUpperCase();
  const rows = [];
  for (const item of [...snapshots.values()].reverse()) {
    const {flight,notes,airports,bay,context,printed,discarded} = item;
    const [mode,unit,volume] = JSON.parse(context);
    if (el("archivePage").value && el("archivePage").value !== mode) continue;
    if (el("discardedOnly").checked && !discarded) continue;
    const info = [mode,unit,volume || "",bay].filter(Boolean).join(" · ");
    if (![info,flight.callsign,flight.departure,flight.arrival].join(" ").toUpperCase().includes(query)) continue;
    const row = document.createElement("article");
    const line = document.createElement("div");
    line.textContent = info+" · "+utc(printed)+" Z"+(discarded ? " · Jeté à "+utc(discarded)+" Z" : "");
    if (discarded && context===scope() && available.has(flight.key)) {
      const restore = document.createElement("button");
      restore.textContent = "Restaurer";
      restore.onclick = ()=>{
        item.discarded = null;
        item.restored = true;
        persistSession();
        render();
        browseArchive();
      };
      line.append(restore);
    }
    const preview = document.createElement("div");
    preview.className = "strip";
    draw(preview,{...flight,printed},airports,notes);
    // Clone without event handlers so the archived copy remains read-only.
    const copy = preview.cloneNode(true);
    copy.querySelectorAll("button,input,select").forEach(n=>{n.disabled=true;n.removeAttribute("title");});
    row.append(line,copy);
    rows.push(row);
  }
  el("total").textContent = rows.length+" / "+snapshots.size;
  el("snapshots").replaceChildren(...(rows.length ? rows : ["Aucun strip à afficher."]));
}

function setupArchive() {
  const trash = document.querySelector("body > footer");
  trash.ondragover = e=>{
    if (!dragging) return;
    e.preventDefault();
    e.dataTransfer.dropEffect="move";
    trash.classList.add("over");
  };
  trash.ondragleave = e=>{
    if (!trash.contains(e.relatedTarget)) trash.classList.remove("over");
  };
  trash.ondrop = e=>{
    e.preventDefault();
    trash.classList.remove("over");
    const item = snapshots.get(snapshotId(dragging));
    if (!dragging || !item) return;
    item.flight.flashUntil=0;
    item.discarded = Date.now();
    dragging = null;
    persistSession();
    render();
  };
  el("trash").onclick = ()=>{
    el("findStrip").value="";
    el("archivePage").value="";
    el("discardedOnly").checked=false;
    browseArchive();
    el("archive").showModal();
    el("snapshots").scrollTop=0;
    el("findStrip").focus();
  };
  for (const id of ["findStrip","archivePage","discardedOnly"]) el(id).oninput=browseArchive;
  el("closeArchive").onclick=()=>el("archive").close();
  el("archive").onclose=()=>el("snapshots").replaceChildren();
}

let handTraffic=[];
function openHand(s,focus) {
  const context=scope();
  const destination=columns().flat().find(b=>b.type==="EVL") || columns().flat().find(b=>b.type==="Libre");
  if (!destination && !s) return notify("Ajoutez une BAY EVL ou Libre pour créer une strip manuscrite.");
  const byCall=new Map();
  for (const flight of [...handTraffic,...aurora.values()]) {
    if (flight.callsign && !byCall.has(flight.callsign)) byCall.set(flight.callsign,flight);
  }
  for (const [callsign,plan] of Object.entries(plans)) {
    const known=byCall.get(callsign);
    byCall.set(callsign,{...known,...plan,callsign});
  }
  const handSources=[...byCall.values()].sort((a,b)=>a.callsign.localeCompare(b.callsign));
  editHand(s?.hand,handSources,controlled(),hand=>{
    if (context!==scope()) return notify("Page modifiée · rouvrez la fiche sur la page souhaitée.");
    const key=s?.key || "hand-"+crypto.randomUUID();
    const id=snapshotId(key);
    const item=snapshots.get(id);
    const printed=item?.printed ?? Date.now();
    const flight={key,hand,label:"HAND",time:printed,printed,callsign:hand.callsign,
      departure:hand.departure,arrival:hand.arrival,aircraft:hand.aircraft,flightRules:hand.rule};
    if (item) item.flight=flight;
    else {
      moves()[key]={bay:destination.name,order:printed};
      snapshots.set(id,{flight,notes:{},airports:[controlled()],context,bay:destination.name,printed});
    }
    persistSession();
    save();
    lastView=null;
    render();
  },focus);
}

function card(s,bay) {
  const node = document.createElement("div");
  node.className = "strip";
  node.dataset.key = s.key;
  if (s.flashUntil>Date.now()) {
    node.dataset.flashUntil=s.flashUntil;
    node.classList.add("activating");
    node.style.animationDelay=(s.flashUntil-Date.now()-5000)+"ms";
  }
  node.draggable = true;
  const records = annotations();
  const notes = {...records[s.key]};
  if (notes.freq) notes.freq=formatFrequency(notes.freq);
  const codes = prefs.assignedCodes ??= {};
  if (s.flightKey && Object.hasOwn(codes,s.flightKey)) notes.code = codes[s.flightKey];
  s.airport = aerodrome([controlled()],s);
  s.transition = transition(s.airport);
  s.volume=page.volume;
  s.appOnly=!!page.appOnly;
  const id = snapshotId(s.key);
  if (!snapshots.has(id) && !s.silent) {
    const generation=pageGeneration;
    soundQueue=soundQueue.then(()=>generation===pageGeneration && invoke("strip_sound")).catch(notify);
  }
  const printed = snapshots.get(id)?.printed ?? Date.now();
  s.printed=printed;
  const flight = {...s,stripDate:new Date(printed).toISOString().slice(0,10)};
  snapshots.set(id,structuredClone({flight,notes,airports:[controlled()],context:scope(),bay,printed}));
  const sources=[...new Map([...stations,...controllers].filter(a=>a.frequency).map(a=>[a.id,{
    id:a.id,frequency:formatFrequency(a.frequency)
  }])).values()];
  s.adjacent=adjacent(s.airport,ownStation || position().name,sources);
  s.nextFrequency=s.next && sources.find(a=>a.id===s.next)?.frequency;
  draw(node,s,[controlled()],notes,async (key,value)=>{
    if (key==="ink") {
      const item=snapshots.get(id);
      const hand=item.flight.hand;
      const fix=/^(fix|pass)([0-4])$/.exec(value.key);
      if (fix) hand.fixes[+fix[2]][fix[1]==="fix"?"name":"time"]=value.value;
      else {
        hand[value.key]=value.value;
        if (["departure","arrival","aircraft","callsign"].includes(value.key)) item.flight[value.key]=value.value;
      }
      persistSession();
      lastView=null;
      setTimeout(render,0);
      return;
    }

    const field=key==="reset" ? value : key;
    if (s.label!=="SIM" && ["heading","level","speed","stand"].includes(field)) {
      let wire=key==="reset" ? "" : value;
      if (field==="heading") {
        wire=wire.replace("°","");
        if (departureSids(s,notes.runway).includes(wire)) wire+=" "+notes.runway;
      }
      if (field==="speed") wire=wire==="mApp"?"FAS":wire==="mLisse"?"MIN":wire;
      try {
        if (field==="level") wire=encodeAltitude(wire);
        await invoke("assign_clearance",{callsign:s.callsign,field,value:wire});
        const live=aurora.get(s.callsign);
        if (live) (live.clearances ??= {})[field]=wire;
      } catch (error) {
        return notify(s.callsign+" · Clairance non confirmée par Aurora · "+error);
      }
    }
    if (key==="call") return trafficAction(s,value);
    if (key==="freq" && value) return trafficAction(s,"Transfer",value,records);
    if (key==="freq" && records[s.key]) delete records[s.key].station;
    if (key==="reset") resetClearance(records[s.key] ??= {},value);
    else if (key === "code" && s.flightKey) codes[s.flightKey] = value;
    else if (["heading","level","speed"].includes(key)) assignClearance(records[s.key] ??= {},key,value,aurora.get(s.callsign)?.altitude);
    else (records[s.key] ??= {})[key] = value;
    save();
    lastView = null;
    render();
  },requestSSR);
  node.ondragstart = e => {
    dragging = s.key;
    e.dataTransfer.setData("text/plain",s.key);
    e.dataTransfer.effectAllowed = "move";
  };
  node.ondragend = () => {
    dragging = null;
    document.querySelectorAll(".before,.after").forEach(n => n.classList.remove("before","after"));
    document.querySelectorAll(".over").forEach(n => n.classList.remove("over"));
    render();
  };
  return node;
}

function bay({name,type,filter,grid,magnet="bottom"}, cards) {
  const manual=type!=="RWY" && magnet==="off";
  const node = document.createElement("section");
  if (type==="RWY") node.className="runway-bay";
  node.dataset.bay=name;
  const heading = document.createElement("h2");
  const title = document.createElement("b");
  title.title = name;
  title.textContent = name;
  const count = document.createElement("span");
  count.textContent = cards.length;
  heading.append(title,count);
  if (filter) {
    const badge=document.createElement("small");
    badge.textContent=filter;
    heading.append(badge);
  }
  const stack = document.createElement("div");
  stack.className = "stack";
  if (type!=="RWY") stack.classList.add(magnet);
  if (grid && type!=="RWY") stack.classList.add("gridded");
  const positions=manual ? ((page.positions ??= {})[JSON.stringify(name)] ??= {}) : {};
  if (manual) {
    const used=new Set();
    const missing=[];
    for (const s of cards) {
      const row=positions[s.key];
      if (!Number.isInteger(row) || row<0 || used.has(row)) missing.push(s);
      else used.add(row);
    }
    let next=0;
    for (const s of missing) {
      while (used.has(next)) next++;
      positions[s.key]=next++;
    }
    if (missing.length) save();
    cards.sort((a,b)=>positions[a.key]-positions[b.key]);
  }
  stack.append(...cards.map(s=>{
    const strip=card(s,name);
    if (manual) strip.style.gridRow=positions[s.key]+1;
    return strip;
  }));
  function slot(y) {
    return Math.max(0,Math.floor((y-stack.getBoundingClientRect().top+stack.scrollTop)/76));
  }
  node.append(heading,stack);
  function insertionIndex(y) {
    const index = Array.from(stack.children).findIndex(child => {
      const rect = child.getBoundingClientRect();
      return y < rect.top + rect.height / 2;
    });
    return index < 0 ? cards.length : index;
  }
  function clearMarker() {
    delete stack.dataset.hover;
    stack.querySelector(".before,.after")?.classList.remove("before","after");
  }
  node.ondragover = e => {
    if (!dragging) return;
    e.preventDefault();
    node.classList.add("over");
    if (manual) {
      stack.dataset.hover="1";
      stack.style.setProperty("--hover",slot(e.clientY)*76+"px");
      return;
    }
    const index = insertionIndex(e.clientY);
    clearMarker();
    if (index < cards.length) stack.children[index].classList.add("before");
    else stack.lastElementChild?.classList.add("after");
  };
  node.ondragleave = e => { if (!node.contains(e.relatedTarget)) { clearMarker(); node.classList.remove("over"); } };
  node.ondrop = e => {
    e.preventDefault();
    if (!dragging) return;
    clearMarker();
    node.classList.remove("over");
    if (type==="RWY" && cards.some(s=>s.key!==dragging))
      return notify("Piste occupée · déplacez d’abord la strip présente");
    if (manual) {
      const row=slot(e.clientY);
      if (cards.some(s=>s.key!==dragging && positions[s.key]===row))
        return notify("Emplacement occupé · choisissez une case libre");
      positions[dragging]=row;
      moves()[dragging]={bay:name,order:row+1};
      lastView=null;
    }
    const moved=snapshots.get(snapshotId(dragging));
    if (moved) moved.flight.flashUntil=0;
    if (!manual) {
      const keys = cards.map(s => s.key);
      const index = insertionIndex(e.clientY);
      keys.splice(index,0,dragging);
      const placements = moves();
      // Remove the original occurrence when moving within the same stack.
      const original = cards.findIndex(s => s.key === dragging);
      if (original >= 0) keys.splice(original + Number(original >= index),1);
      keys.forEach((key,i) => { placements[key] = {bay:name,order:i+1}; });
    }
    dragging = null;
    save();
    render();
  };
  return node;
}

function render() {
  if (resizing || dragging || document.activeElement?.classList.contains("ink-entry") || document.activeElement?.classList.contains("coord") || document.querySelector(".choices:popover-open")) return;
  const traffic = predictions.map(s => {
    const candidate=plans[s.callsign];
    const f=candidate && candidate.departure===s.departure && candidate.arrival===s.arrival ? candidate:null;
    if (f) {
      const {remarks,...display}=f;
      s = {...s,...display,fplId:f.fplId ?? s.fplId,filedLevel:f.level || "",filedRoute:f.route,aircraft:f.aircraft || s.aircraft,route:f.route || s.route};
    }
    const live = aurora.get(s.callsign);
    if (typeof live?.ground==="boolean") s={...s,ground:live.ground};
    if (Number.isFinite(live?.groundSpeed)) s={...s,groundSpeed:live.groundSpeed};
    if (live?.next) s={...s,next:live.next};
    if (Number.isFinite(live?.heading)) s={...s,heading:live.heading};
    const p = profiles.get(s.callsign);
    if (p && Date.now()-p.loaded < 180000 && p.departure === s.departure && p.arrival === s.arrival) {
      s={...s,fplId:s.fplId ?? p.fplId,fplRevision:s.fplRevision ?? p.fplRevision,filedLevel:s.filedLevel || p.level || "",points:p.points,sampled:p.sampled,sid:p.sid,star:p.star,takeoff:p.takeoff,flightRules:p.flightRules || s.flightRules,speed:p.speed || s.speed,eobt:p.eobt,ground:s.ground ?? p.ground,
        aircraft:p.aircraft || s.aircraft,route:p.route || s.route,level:p.level || s.level};
    } else if (live) {
      s={...s,filedLevel:s.filedLevel || live.level || "",route:live.route || s.route,level:live.level || s.level,aircraft:live.aircraft || s.aircraft};
    }
    const history=planHistory[scope()] ??= {};
    return {...s,key:planKey(history,s,f)};

  });
  if (traffic.some(s=>s.startup)) {
    for (const flight of traffic) {
      if (flight.startup && completedAtStartup(flight,flight.startup)) discardAtStartup(flight);
      delete flight.startup;
    }
    for (const prediction of predictions) delete prediction.startup;
    persistSession();
  }
  traffic.push(...structuredClone(demos.get(scope()) || []));
  const busy = new Map();
  let synced=false;
  for (const flight of traffic) {
    const airport=aerodrome([controlled()],flight);
    const live=aurora.get(flight.callsign);
    if (live && flight.label!=="SIM") {
      const records=annotations(),notes=records[flight.key] || {};
      if (syncClearances(notes,live,transition(airport).ta)) {
        records[flight.key]=notes;
        synced=true;
      }
    }
    if (!busy.has(airport)) busy.set(airport,new Map());
    for (const gate of [...(aurora.get(flight.callsign)?.gates || []),annotations()[flight.key]?.stand]) {
      if (gate) busy.get(airport).set(gate,flight.callsign);
    }
  }
  for (const flight of traffic) {
    const airport=aerodrome([controlled()],flight);
    flight.occupied=[...busy.get(airport)].filter(([,id])=>id!==flight.callsign).map(([g])=>g);
  }
  if (synced) { save(); lastView=null; }
  handTraffic=traffic;
  for (const item of snapshots.values()) {
    if (item.context!==scope() || !item.flight.hand) continue;
    const flight=item.flight;
    const destination=columns().flat().find(b=>b.type==="EVL" || b.type==="Libre");
    if (destination && !columns().flat().some(b=>b.name===moves()[flight.key]?.bay))
      moves()[flight.key]={bay:destination.name,order:item.printed};
    traffic.push({key:flight.key,hand:flight.hand,label:"HAND",time:item.printed,callsign:flight.callsign,
      departure:flight.departure,arrival:flight.arrival,aircraft:flight.aircraft,flightRules:flight.flightRules});
  }
  const now=Date.now();
  const bays = distribute(columns(),traffic,moves(),now);
  available = new Set();
  for (const [name,cards] of bays) {
    bays.set(name,cards.filter(s=>{
      available.add(s.key);
      const old=snapshots.get(snapshotId(s.key));
      if (old?.discarded) return false;
      const note=annotations()[s.key];
      if (s.departure===controlled()) {
        s.sidRunway=note?.runway;
        if (note?.heading && departureSids(s,note.runway).includes(note.heading)) s.sid=note.heading;
      }
      if (s.arrival===controlled()) s.starRunway=note?.runway;
      if (!s.hand) Object.assign(s,stripLifecycle(s,kind(s,[controlled()]),old?.flight,now));
      return true;
    }));
  }
  const layout=columns().flat();
  for (const runway of layout.filter(b=>b.type==="RWY")) {
    const cards=bays.get(runway.name);
    if (cards.length<2) continue;
    const fallback=layout.find(b=>b.type==="EVL" && !b.filter) || layout.find(b=>b.type!=="RWY");
    cards.sort((a,b)=>Number(moves()[b.key]?.bay===runway.name)-Number(moves()[a.key]?.bay===runway.name));
    const overflow=cards.splice(1);
    if (fallback) bays.get(fallback.name).push(...overflow);
    else notify(runway.name+" occupée · "+overflow.length+" en attente de place");
  }
  for (const prediction of predictions) prediction.silent=false;
  const view = JSON.stringify([new Date().toISOString().slice(0,10),scope(),columns(),stations,controllers,ownStation,prefs.transitions,[...bays]]);
  if (view === lastView) return;
  lastView = view;
  const board = el("board");

  const stacks = new Map(Array.from(board.querySelectorAll(".stack"), n=>[n.previousElementSibling.firstChild.textContent,n.matches(".off,.top")?n.scrollTop:n.scrollHeight-n.clientHeight-n.scrollTop]));
  board.style.gridTemplateColumns = "repeat("+Math.max(1,columns().length)+",minmax(0,1fr))";
  board.replaceChildren(...columns().map((group,index) => {
    const col = document.createElement("div");
    col.className = "column";
    col.append(...group.map(item=>bay(item,bays.get(item.name))));
    return col;
  }));
  [...board.children].forEach((col,index)=>{
    const heights=page.heights ??= [];
    resizeColumn(col,columns()[index],heights[index] ??= [],active=>{
      resizing=active;
      if (!active) save();
    });
  });
  if (!columns().length) {
    const empty=document.createElement("button");
    empty.className="empty-board";
    empty.textContent="+ Configurer ce tableau";
    empty.onclick=()=>el("config").click();
    board.append(empty);
  }
  persistSession();
  for (const field of board.querySelectorAll(".clearances")) field.scrollTop = field.scrollHeight;
  for (const stack of board.querySelectorAll(".stack")) {
    const offset=stacks.get(stack.previousElementSibling.firstChild.textContent) || 0;
    stack.scrollTop=stack.matches(".off,.top")?offset:stack.scrollHeight-stack.clientHeight-offset;
  }

}

const approaches = new Map();
let volumeRequest=0;
async function loadVolumes(airport,selected="") {
  const request=++volumeRequest;
  const selector=el("volume");
  selector.replaceChildren(new Option("Aérodrome · "+airport,""));
  if (selected) selector.add(new Option(selected,selected,true,true));
  if (!/^[A-Z]{4}$/.test(airport)) return;
  try {
    const rows=catalogue || (await invoke("forecast",{endpoint:"catalogue",id:""})).rows;
    if (request!==volumeRequest) return;
    if (!approaches.has(airport)) {
      const options=await approachVolumes(rows,airport,id=>invoke("forecast",{endpoint:"volume-info",id}));
      if (request!==volumeRequest) return;
      approaches.set(airport,options);
    }
    for (const r of approaches.get(airport)) {
      if (r.positionId!==selected) selector.add(new Option(r.positionId+" · "+(r.label || ""),r.positionId));
    }
  } catch(error) {
    if (request===volumeRequest) el("error").textContent=String(error);
  }
}
async function sync() {
  clearTimeout(timer);
  const planRequest=refreshPlans();
  const token = ++revision;
  const get = (endpoint,id="") => invoke("forecast",{endpoint,id});
  const airports = [controlled()];
  let delay = 30000;
  el("feed").textContent = "Actualisation…";
  try {
    if (!catalogue) {
      const data = await get("catalogue");
      if (token !== revision) return;
      catalogue = data.rows;
      approaches.clear();
    }
    if (!targets) {
      const result = page.volume ? {targets:[{id:page.volume}],missing:[]} :
        await airportTargets(catalogue,airports,id => get("volume-info",id));
      if (token !== revision) return;
      targets = result;
    }
    const requests = new Map();
    const results = await Promise.all(targets.targets.map(async t => {
      if (!requests.has(t.id)) requests.set(t.id,get("flights",t.id));
      const data = await requests.get(t.id);
      return data.pending ? null : flights(data,t,airports);
    }));
    if (token !== revision) return;
    const pending = results.includes(null);
    if (pending) delay = 5000;
    const sources=targets.targets.map(t=>JSON.stringify([scope(),t]));
    const initial=results.flatMap((list,i)=>list && !loadedSources.has(sources[i])?list:[]);
    if (initial.some(s=>s.label!=="ENTRY")) {
      await planRequest;
      if (token!==revision) return;
      const unknown=initial.filter(s=>s.label==="ETD" && typeof plans[s.callsign]?.ground!=="boolean"
        && typeof aurora.get(s.callsign)?.ground!=="boolean");
      if (unknown.length) await enrich(token,get,unknown);
      if (token!==revision) return;
    }
    predictions = results.flatMap((list,i) => {
      const source=sources[i];
      if (!list) return predictions.filter(s=>s.source===source);
      const startup=loadedSources.has(source)?undefined:Date.now();
      loadedSources.add(source);
      // When a route crosses the same volume twice, the earlier exit must
      // not discard the strip for the next visit.
      if (page.volume) {
        const now=Date.now();
        const active=new Set(list.filter(s=>!completedAtStartup(s,now)).map(s=>s.key));
        list=list.filter(s=>!active.has(s.key) || !completedAtStartup(s,now));
      }
      const initialLoad=!initialSources.has(source);
      initialSources.add(source);
      const cutoff=Date.now()+30*60000;
      return list.map(s=>({...s,source,startup,silent:initialLoad && s.time<=cutoff}));
    });
    el("feed").textContent = [
      pending ? "Calcul iATFM en cours…" : "H−30 · "+predictions.length+" prévus · "+utc(Date.now())+"Z",
      targets.missing.length ? "Volumes introuvables "+targets.missing.join(", ") : "",
      !airports.length ? "Configurez un aérodrome" : ""
    ].filter(Boolean).join(" · ");
    render();
    void enrich(token,get);
  } catch (error) {
    if (token === revision) el("feed").textContent = String(error)+(predictions.length ? " · dernières prévisions conservées" : "");
  } finally {
    if (token === revision) timer = setTimeout(sync,delay);
  }
}

function addTab(item) {
  const button = document.createElement("button");
  button.textContent = item.name;
  button.title = item.volume || controlled();
  button.dataset.page = item.name;
  button.onclick = () => openPage(item);
  el("addPage").before(button);
  el("archivePage").add(new Option(item.name,item.name));
}

function setupPages() {
  el("addPage").onclick = () => {
    el("pageName").value = "";
    el("pageError").textContent = "";
    el("newPage").showModal();
  };
  el("cancelPage").onclick = () => el("newPage").close();
  el("createPage").onsubmit = event => {
    event.preventDefault();
    const name = el("pageName").value.trim();
    const names = pages.map(p=>p.name);
    if (!name || names.some(n=>n.toUpperCase()===name.toUpperCase())) {
      el("pageError").textContent = "Choisis un nom non vide et unique.";
      return;
    }
    const item={name,layout:[],volume:""};
    pages.push(item);
    try { save(); }
    catch (error) { pages.pop(); el("pageError").textContent=String(error); return; }
    addTab(item);
    el("newPage").close();
    openPage(item);
    el("config").click();
  };
}

function openPage(next = page) {
  pageGeneration++;
  initialSources.clear();
  page = next;
  prefs.active=settings.selected_position;
  airportPrefs.last=pageName();
  save();
  lastView=null;
  for (const tab of document.querySelectorAll("nav button:not(#addPage)")) {
    tab.setAttribute("aria-pressed",String((tab.dataset.page || tab.id) === pageName()));
  }
  el("position").value = position().name;
  el("unit").textContent=[controlled(),page.volume].filter(Boolean).join(" · ");
  predictions = [];
  targets = null;
  render();
  sync();
}

function refreshPositions() {
  el("position").replaceChildren(...settings.positions.map(p => new Option(p.name,p.name)));
  el("position").value = settings.selected_position;
}

async function start() {
  setupArchive();
  setupPages();
  [settings] = await invoke("load_board");
  initProfiles();
  el("sync").onclick = () => { catalogue = targets = null; sync(); };
  const tick = () => { el("clock").textContent = utc(Date.now())+" Z"; render(); };
  tick();
  setInterval(tick,1000);
  await listen("aurora", ({payload:[source,update]}) => {
    if (source !== session) return;
    if (update.kind==="controllers") {
      controllers=update.value.filter(v=>v.includes(":")).map(v=>{const [id,frequency]=v.split(":");return {id,frequency};});
      render();return;
    }
    if (update.kind==="station") {ownStation=update.value;followStation(ownStation);render();return;}
    if (update.kind === "status") {
      connectionStatus(update.value);
      return;
    }
    if (update.kind === "delete") aurora.delete(update.value);
    else {
      const live=update.value;
      aurora.set(live.callsign,live);
      if (!predictions.some(s=>s.callsign===live.callsign)) return;

    }
    render();
  });
  el("handAdd").onclick=()=>openHand();
  el("simulate").onclick = () => {
    const list = demos.get(scope()) || [];
    const local = controlled() || "LFPG";
    const out = list.length % 2 === 0;
    const callsign = "SIM"+(101+list.length);
    list.push({key:callsign,callsign,departure:out ? local : "EGLL",arrival:out ? "EGLL" : local,
      flightRules:"I",aircraft:"A320",level:"FL100",route:"DCT OKIPA",bay:out ? outbound : inbound,
      time:Date.now()+900000,label:"SIM"});
    demos.set(scope(),list);
    render();
  };

  el("connect").onclick=connect;
  connect();
  void setupSharing({invoke,listen,notify}).catch(notify);
  el("position").onchange=()=>{
    el("dialog").close();
    activate(el("position").value);
  };
  let newProfile, draftPages, selected, limits, readLayout;
  function showLimits(code) {
    el("ta").value=limits[code]?.ta || "";
    el("tl").value=limits[code]?.tl || "";
  }
  function stagePage() {
    const airport=el("icao").value.toUpperCase();
    if (!/^[A-Z]{4}$/.test(airport)) throw Error("Indiquez un code OACI de quatre lettres.");
    const ta=+el("ta").value,tl=+el("tl").value;
    if (!!ta!==!!tl || ta>tl*100 || !el("ta").checkValidity() || !el("tl").checkValidity())
      throw Error("Vérifiez la TA et le TL.");
    const layout=readLayout();
    if (ta) limits[airport]={ta,tl,source:"manuel"};
    else delete limits[airport];
    if (JSON.stringify(layout)!==JSON.stringify(selected.layout)) delete selected.heights;
    Object.assign(selected,{airport,volume:el("volume").value,appOnly:el("appOnly").checked,layout});
  }
  function pageAction(mode) {
    const adding=mode==="add";
    el("pageAction").hidden=!mode;
    el("draftName").hidden=!adding;
    el("draftName").value="";
    el("deleteQuestion").textContent=mode==="delete"?"Supprimer « "+selected.name+" » du profil ?":"";
    el("applyPage").textContent=adding?"Créer la page":"Confirmer la suppression";
    el("applyPage").classList.toggle("danger",mode==="delete");
    el("settings").querySelector(".primary").disabled=!!mode;
    el("error").textContent="";
    if (adding) el("draftName").focus();
  }
  function editPage(item) {
    selected=item;
    el("appOnly").checked=!!item.appOnly;
    pageAction(null);
    const picker=el("profilePage");
    picker.replaceChildren(...draftPages.map(p=>new Option(p.name,p.name)));
    picker.value=item.name;
    el("removeProfilePage").disabled=draftPages.length===1;
    const airport=item.airport || settings.selected_position;
    el("icao").value=airport;
    loadVolumes(airport,item.volume);
    showLimits(airport);
    readLayout=editor(item.layout,()=>{delete item.heights;});
  }
  el("profilePage").onchange=()=>{
    try {
      stagePage();
      editPage(draftPages.find(p=>p.name===el("profilePage").value));
    } catch(error) {
      el("profilePage").value=selected.name;
      el("error").textContent=String(error);
    }
  };
  el("addProfilePage").onclick=()=>pageAction("add");
  el("removeProfilePage").onclick=()=>pageAction("delete");
  el("dismissPage").onclick=()=>pageAction(null);
  el("draftName").onkeydown=e=>{
    if (e.key==="Enter") {e.preventDefault();el("applyPage").click();}
  };
  el("applyPage").onclick=()=>{
    if (el("draftName").hidden) {
      if (draftPages.length<2) return;
      const index=draftPages.indexOf(selected);
      draftPages.splice(index,1);
      editPage(draftPages[Math.min(index,draftPages.length-1)]);
      return;
    }
    const name=el("draftName").value.trim();
    if (!name || draftPages.some(p=>p.name.toUpperCase()===name.toUpperCase())) {
      el("error").textContent="Choisissez un nom de page non vide et unique.";
      return;
    }
    try {stagePage();} catch(error) {el("error").textContent=String(error);return;}
    const item={name,layout:[],airport:selected.airport,volume:""};
    draftPages.push(item);
    editPage(item);
  };
  el("icao").oninput=()=>{
    const airport=el("icao").value.toUpperCase();
    loadVolumes(airport,airport===(selected.airport || settings.selected_position)?selected.volume:"");
    showLimits(airport);
  };
  el("newAirport").onclick=()=>{
    newProfile=true;
    pageAction(null);
    el("title").textContent="Nouveau profil Aurora";
    for (const id of ["profilePage","removeProfilePage","addProfilePage","newAirport"]) el(id).disabled=true;
    loadVolumes("");
    for (const id of ["icao","alias","ta","tl"]) el(id).value="";
    el("icao").focus();
  };
  el("config").onclick=()=>{
    newProfile=false;
    el("title").textContent="Profil "+settings.selected_position;
    for (const id of ["profilePage","addProfilePage","newAirport"]) el(id).disabled=false;
    draftPages=structuredClone(pages);
    limits=structuredClone(prefs.transitions || {});
    editPage(draftPages[pages.indexOf(page)]);
    el("alias").value=airportPrefs.alias || "";
    el("error").textContent="";
    el("dialog").showModal();
    el("dialog").querySelector(".profile-body").scrollTop=0;
  };
  el("cancel").onclick=()=>el("dialog").close();
  el("settings").onsubmit=async event=>{
    event.preventDefault();
    try {
      const airport=el("icao").value.toUpperCase();
      const code=newProfile?airport:settings.selected_position;
      const create=newProfile;
      if (!el("pageAction").hidden) return;
      if (create && airports[code]) throw Error("Sélectionnez ce profil dans la liste des aéroports.");
      const alias=el("alias").value.trim().toUpperCase();
      if (alias && Object.entries(airports).some(([id,p])=>id!==code && p.alias===alias))
        throw Error("Indicatif déjà associé à un autre aéroport.");
      stagePage();
      const next={selected_position:code,positions:[...settings.positions]};
      if (create) next.positions.push({name:code,airports:[code]});
      await invoke("save_settings",{settings:next});
      settings=next;
      prefs.transitions=limits;
      const profile=airports[code] ??= {pages:[]};
      profile.alias=alias;
      profile.boards=create?[selected]:draftPages;
      profile.last=selected.name;
      el("dialog").close();
      activate(code);
    } catch(error) {el("error").textContent=String(error);}
  };
}
start().catch(notify);
