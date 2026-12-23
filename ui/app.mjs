import {setupSharing} from "./sharing.mjs";
import {editor,resizeColumn} from "./editor.mjs";
import {adjacent,resetClearance,stationFor,aerodrome,assignClearance,reached} from "./clearances.mjs";
import {draw} from "./strip.mjs";
import {defaults, migrateColumns, parseLayout, approachVolumes, profile, airportTargets, flights, distribute, inbound, outbound} from "./board.mjs";

const {invoke} = window.__TAURI__.core;
const {listen} = window.__TAURI__.event;
const el = id => document.getElementById(id);
const notify = error => { el("notice").textContent = String(error); };
const position = () => settings.positions.find(p => p.name === settings.selected_position);
const prefs = JSON.parse(localStorage.getItem("board-v2") || "{}");
const save = () => localStorage.setItem("board-v2", JSON.stringify(prefs));
if (!prefs.groundLayout) {
  if (prefs.LOC) prefs.previousLocLayout = prefs.LOC;
  delete prefs.LOC;
  prefs.groundLayout = true;
  save();
}
if (migrateColumns(prefs)) save();
const utc = ms => new Date(ms).toISOString().slice(11,19);
const aurora = new Map(), demos = new Map();
let settings, session = 0, page = "LOC", predictions = [], catalogue, targets, revision = 0;
let dragging, timer, lastView;
let custom = null;
let pages, airportPrefs, resizing=false, retry, followed="";
const pagePrefs = () => custom || airportPrefs;
const airports = prefs.airports ??= {};
function activate(code) {
  settings.selected_position=code;
  airportPrefs=airports[code] ??= {pages:[]};
  pages=airportPrefs.pages;
  document.querySelectorAll("nav [data-page]").forEach(b=>b.remove());
  el("archivePage").options.length=4;
  pages.forEach(addTab);
  refreshPositions();
  const selected=pages.find(p=>p.name===airportPrefs.last);
  openPage(selected?.type || (Object.hasOwn(defaults,airportPrefs.last)?airportPrefs.last:"LOC"),selected || null);
}
function initProfiles() {
  const codes=[...new Set([...settings.positions.flatMap(p=>p.airports),...Object.keys(airports)].filter(a=>/^[A-Z]{4}$/.test(a)))];
  if (!codes.length) codes.push("LFPG");
  const initial=position()?.airports[0];
  for (const code of codes) {
    if (airports[code]) {
      migrateColumns(airports[code]);
      for (const item of airports[code].pages) migrateColumns(item);
      continue;
    }
    const items=structuredClone((prefs.pages || []).filter(item=>settings.positions.some(p=>p.name===item.position && p.airports.includes(code))));
    for (const item of items) migrateColumns(item);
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
  if (code!==controlled() && settings.positions.some(p=>p.name===code)) activate(code);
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
  invoke("connect",{session:source,host:settings.host,port:settings.port,native:prefs.protocol!=="json"})
    .catch(error=>{if(source===session) connectionStatus(String(error));});
}
const pageName = () => custom?.name || page;
const scope = () => JSON.stringify([pageName(),position().name,page === "APP" && pagePrefs().volume]);
const moves = () => prefs[scope()] ??= {};
const columns = () => pagePrefs()[page] || defaults[page];

let stations = [], controllers = [], ownStation="";
const pendingActions = new Set();
async function trafficAction(s,action,target,records) {
  if (s.label==="SIM") return notify("Trafic simulé");
  if (pendingActions.has(s.callsign)) return;
  pendingActions.add(s.callsign);
  const id=snapshotId(s.key);
  try {
    await invoke("traffic_action",{host:settings.host,port:settings.port,action,callsign:s.callsign,station:target?.id ?? null});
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
  const code = position().name.split("_")[0];
  return position().airports.includes(code) ? code : position().airports[0];
}
function transition(airport) {
  const live=stationFor(airport,stations);
  return live.ta ? live : {...live,...prefs.transitions?.[airport]};
}
let plans = {}, lastPlans = 0, loadingPlans = false;
async function refreshPlans() {
  if (loadingPlans || Date.now()-lastPlans < 30000) return;
  loadingPlans = true;
  try {
    const data = await invoke("ivao_plans");
    plans = data.plans;
    stations = data.stations;
    lastPlans = Date.now();
    el("ivao").textContent = "";
    render();
  } catch { stations = []; el("ivao").textContent = "Flux IVAO indisponible"; }
  finally { loadingPlans = false; }
}
const pendingSSR = new Set();
async function requestSSR(s,rules,update) {
  if (pendingSSR.has(s.callsign)) return;
  if (s.label === "SIM") return notify("SSR simulé · clic droit pour saisir");
  pendingSSR.add(s.callsign);
  notify("Demande SSR · "+s.callsign);
  try {
    const airport = [s.departure,s.arrival].find(a=>position().airports.includes(a)) || position().airports[0] || s.departure;
    const code = await invoke("request_ssr",{airport,origin:s.departure,destination:s.arrival,
      rules:rules === "S" ? "V" : rules,military:Boolean(s.military)});
    update("code",code);
    notify(s.callsign+" · SSR "+code);
  } catch (error) { notify(error); }
  finally { pendingSSR.delete(s.callsign); }
}
const profiles = new Map();
const filters = () => page === "APP" ? pagePrefs().filters || [] : [];
const annotations = () => (prefs.notes ??= {})[scope()] ??= {};
async function enrich(token,get) {
  const queue = [...new Set(predictions.filter(s=>s.time <= Date.now()+31*60000).map(s=>s.callsign))]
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
let soundQueue = Promise.resolve();
const archiveKey = "strip-session";
const snapshots = new Map(JSON.parse(sessionStorage.getItem(archiveKey) || "[]"));
const snapshotId = key => JSON.stringify([scope(),key]);
let available = new Set();

function persistSession() {
  try { sessionStorage.setItem(archiveKey,JSON.stringify([...snapshots])); }
  catch { notify("Stockage de session plein · archives conservées en mémoire"); }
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
        persistSession();
        render();
        browseArchive();
      };
      line.append(restore);
    }
    const preview = document.createElement("div");
    preview.className = "strip";
    draw(preview,flight,airports,notes);
    // Clone without event handlers so the archived copy remains read-only.
    const copy = preview.cloneNode(true);
    copy.querySelectorAll("button,input").forEach(n=>{n.disabled=true;n.removeAttribute("title");});
    row.append(line,copy);
    rows.push(row);
  }
  el("total").textContent = rows.length+" / "+snapshots.size;
  el("snapshots").replaceChildren(...(rows.length ? rows : ["Aucun strip à afficher."]));
}

function setupArchive() {
  const trash = el("trash");
  trash.ondragover = e=>{
    if (!dragging) return;
    e.preventDefault();
    e.dataTransfer.dropEffect="move";
    trash.classList.add("over");
  };
  trash.ondragleave = ()=>trash.classList.remove("over");
  trash.ondrop = e=>{
    e.preventDefault();
    trash.classList.remove("over");
    const item = snapshots.get(snapshotId(dragging));
    if (!dragging || !item) return;
    item.discarded = Date.now();
    dragging = null;
    persistSession();
    render();
  };
  trash.onclick = ()=>{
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

function card(s,bay) {
  const node = document.createElement("div");
  node.className = "strip";
  node.dataset.key = s.key;
  node.draggable = true;
  const records = annotations();
  const notes = {...records[s.key]};
  const codes = prefs.assignedCodes ??= {};
  if (s.flightKey && Object.hasOwn(codes,s.flightKey)) notes.code = codes[s.flightKey];
  s.airport = aerodrome([controlled(),...position().airports].filter(Boolean),s);
  s.transition = transition(s.airport);
  s.page=page;
  const id = snapshotId(s.key);
  if (!snapshots.has(id)) soundQueue = soundQueue.then(()=>invoke("strip_sound")).catch(notify);
  const printed = snapshots.get(id)?.printed ?? Date.now();
  const flight = {...s,stripDate:new Date().toISOString().slice(0,10)};
  snapshots.set(id,structuredClone({flight,notes,airports:position().airports,context:scope(),bay,printed}));
  const sources=[...new Map([...stations,...controllers].filter(a=>a.frequency).map(a=>[a.id,{
    id:a.id,frequency:Number.isFinite(+a.frequency) ? (+a.frequency).toFixed(3) : a.frequency
  }])).values()];
  s.adjacent=adjacent(s.airport,ownStation || position().name,sources);
  s.nextFrequency=s.next && sources.find(a=>a.id===s.next)?.frequency;
  draw(node,s,position().airports,notes,(key,value)=>{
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

function bay(name, cards) {
  const node = document.createElement("section");
  if (name==="RUNWAY") node.className="runway-bay";
  node.dataset.bay=name;
  const heading = document.createElement("h2");
  const title = document.createElement("b");
  title.title = name;
  title.textContent = name;
  const count = document.createElement("span");
  count.textContent = cards.length;
  heading.append(title,count);
  const stack = document.createElement("div");
  stack.className = "stack";
  stack.append(...cards.map(s=>card(s,name)));
  node.append(heading,stack);
  function insertionIndex(y) {
    const index = Array.from(stack.children).findIndex(child => {
      const rect = child.getBoundingClientRect();
      return y < rect.top + rect.height / 2;
    });
    return index < 0 ? cards.length : index;
  }
  function clearMarker() {
    stack.querySelector(".before,.after")?.classList.remove("before","after");
  }
  node.ondragover = e => {
    if (!dragging) return;
    e.preventDefault();
    node.classList.add("over");
    const index = insertionIndex(e.clientY);
    clearMarker();
    if (index < cards.length) stack.children[index].classList.add("before");
    else stack.lastElementChild?.classList.add("after");
  };
  node.ondragleave = e => { if (!node.contains(e.relatedTarget)) { clearMarker(); node.classList.remove("over"); } };
  node.ondrop = e => {
    e.preventDefault();
    if (!dragging) return;
    const keys = cards.map(s => s.key);
    const index = insertionIndex(e.clientY);
    keys.splice(index,0,dragging);
    const placements = moves();
    // Remove the original occurrence when moving within the same stack.
    const original = cards.findIndex(s => s.key === dragging);
    if (original >= 0) keys.splice(original + Number(original >= index),1);
    keys.forEach((key,i) => { placements[key] = {bay:name,order:i+1}; });
    clearMarker();
    node.classList.remove("over");
    dragging = null;
    save();
    render();
  };
  return node;
}

function render() {
  if (resizing || dragging || document.activeElement?.classList.contains("coord") || document.querySelector(".choices:popover-open")) return;
  const traffic = predictions.map(s => {
    const f = plans[s.callsign];
    if (f && f.departure === s.departure && f.arrival === s.arrival) {
      s = {...s,...f,filedLevel:f.level || "",filedRoute:f.route,aircraft:f.aircraft || s.aircraft,route:f.route || s.route};
    }
    const live = aurora.get(s.callsign);
    if (typeof live?.ground==="boolean") s={...s,ground:live.ground};
    if (live?.next) s={...s,next:live.next};
    if (Number.isFinite(live?.heading)) s={...s,heading:live.heading};
    const p = profiles.get(s.callsign);
    if (p && Date.now()-p.loaded < 180000 && p.departure === s.departure && p.arrival === s.arrival) {
      return {...s,filedLevel:s.filedLevel || p.level || "",points:p.points,flightRules:p.flightRules || s.flightRules,speed:p.speed || s.speed,eobt:p.eobt,ground:s.ground ?? p.ground,
        aircraft:p.aircraft || s.aircraft,route:p.route || s.route,level:p.level || s.level};
    }
    return live ? {...s,filedLevel:s.filedLevel || live.level || "",route:live.route || s.route,level:live.level || s.level,aircraft:live.aircraft || s.aircraft} : s;
  });
  if (page==="APP") {
    for (let i=traffic.length-1;i>=0;i--) if (traffic[i].bay===outbound && traffic[i].ground!==false) traffic.splice(i,1);
  }
  traffic.push(...(demos.get(scope()) || []));
  const busy = new Map();
  for (const flight of traffic) {
    const airport=aerodrome(position().airports,flight);
    if (!busy.has(airport)) busy.set(airport,new Map());
    for (const gate of [...(aurora.get(flight.callsign)?.gates || []),annotations()[flight.key]?.stand]) {
      if (gate) busy.get(airport).set(gate,flight.callsign);
    }
  }
  for (const flight of traffic) {
    const airport=aerodrome(position().airports,flight);
    flight.occupied=[...busy.get(airport)].filter(([,id])=>id!==flight.callsign).map(([g])=>g);
  }
  const bays = distribute(columns(),traffic,moves(),Date.now(),filters());
  available = new Set();
  for (const [name,cards] of bays) {
    bays.set(name,cards.filter(s=>{
      available.add(s.key);
      return !snapshots.get(snapshotId(s.key))?.discarded;
    }));
  }
  const view = JSON.stringify([new Date().toISOString().slice(0,10),scope(),columns(),filters(),stations,controllers,ownStation,prefs.transitions,[...bays]]);
  if (view === lastView) return;
  lastView = view;
  const board = el("board");

  const stacks = new Map(Array.from(board.querySelectorAll(".stack"), n=>[n.previousElementSibling.firstChild.textContent,n.scrollHeight-n.clientHeight-n.scrollTop]));
  board.style.gridTemplateColumns = "repeat("+columns().length+",minmax(0,1fr))";
  board.replaceChildren(...columns().map((names,index) => {
    const col = document.createElement("div");
    col.className = "column";
    if (names.includes("EVL")) col.dataset.evl="";
    col.append(...names.map(name => bay(name,bays.get(name))));
    const heights=(pagePrefs().heights ??= {})[page] ??= [];
    resizeColumn(col,names,heights[index] ??= [],active=>{
      resizing=active;
      if (!active) save();
    });
    if (filters()[index]?.length) {
      const badge = document.createElement("small");
      badge.textContent = filters()[index].join(" / ");
      col.querySelector("h2").append(badge);
    }
    return col;
  }));
  persistSession();
  for (const field of board.querySelectorAll(".clearances")) field.scrollTop = field.scrollHeight;
  for (const stack of board.querySelectorAll(".stack")) {
    stack.scrollTop = stack.scrollHeight-stack.clientHeight-(stacks.get(stack.previousElementSibling.firstChild.textContent) || 0);
  }

}

const approaches = new Map();
async function sync() {
  clearTimeout(timer);
  void refreshPlans();
  const token = ++revision;
  const get = (endpoint,id="") => invoke("forecast",{endpoint,id});
  const airports = position().airports;
  let delay = 30000;
  el("feed").textContent = "Actualisation…";
  try {
    if (!catalogue) {
      const data = await get("catalogue");
      if (token !== revision) return;
      catalogue = data.rows;
      approaches.clear();
    }
    if (page === "APP") {
      const airport = controlled();
      if (!approaches.has(airport)) {
        el("volume").replaceChildren(new Option("Vérification des secteurs…",""));
        el("volume").disabled = true;
        const rows = await approachVolumes(catalogue,airport,id=>get("volume-info",id));
        if (token !== revision) return;
        approaches.set(airport,rows);
      }
      const options = approaches.get(airport);
      el("volume").disabled = !options.length;
      el("volume").replaceChildren(new Option(options.length ? "Choisir une approche" : "Aucune approche avec ES",""),
        ...options.map(r=>new Option(r.positionId+" · "+(r.label || ""),r.positionId)));
      if (pagePrefs().volume && !options.some(r=>r.positionId === pagePrefs().volume)) {
        pagePrefs().volume = "";
        save();
        if (page === "APP") { predictions = []; targets = null; el("unit").textContent = "APP"; render(); }
      }
      el("volume").value = pagePrefs().volume || "";
    }
    if (page === "APP" && !pagePrefs().volume) {
      el("feed").textContent = !controlled() ? "Configurez un aérodrome" : el("volume").disabled ? "Aucune approche avec ES pour "+controlled() : "Sélectionnez un volume iATFM";
      return;
    }
    if (!targets) {
      const result = page === "APP" ? {targets:[{id:pagePrefs().volume}],missing:[]} :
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
    predictions = results.flatMap((list,i) => {
      const source = JSON.stringify(targets.targets[i]);
      return list ? list.map(s => ({...s,source})) : predictions.filter(s => s.source === source);
    });
    el("feed").textContent = [
      pending ? "Calcul iATFM en cours…" : "H−30 · "+predictions.length+" prévus · "+utc(Date.now())+"Z",
      targets.missing.length ? "Volumes introuvables "+targets.missing.join(", ") : "",
      page !== "APP" && !airports.length ? "Configurez un aérodrome "+page : ""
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
  button.title = item.type;
  button.dataset.page = item.name;
  button.onclick = () => openPage(item.type,item);
  el("addPage").before(button);
  el("archivePage").add(new Option(item.name,item.name));
}

function setupPages() {
  el("addPage").onclick = () => {
    el("pageName").value = "";
    el("template").value = page;
    el("pageError").textContent = "";
    el("newPage").showModal();
  };
  el("cancelPage").onclick = () => el("newPage").close();
  el("createPage").onsubmit = event => {
    event.preventDefault();
    const name = el("pageName").value.trim();
    const names = [...Object.keys(defaults),...pages.map(p=>p.name)];
    if (!name || names.some(n=>n.toUpperCase()===name.toUpperCase())) {
      el("pageError").textContent = "Choisis un nom non vide et unique.";
      return;
    }
    const type = el("template").value;
    const item = {name,type,position:position().name,[type]:structuredClone(airportPrefs[type] || defaults[type])};
    if (type==="APP") item.filters = structuredClone(airportPrefs.filters || []);
    pages.push(item);
    try { save(); }
    catch (error) { pages.pop(); el("pageError").textContent=String(error); return; }
    addTab(item);
    el("newPage").close();
    openPage(type,item);
  };
}

function openPage(next = page, item = custom) {
  custom = item;
  page = next;
  prefs.active=controlled();
  airportPrefs.last=pageName();
  save();
  lastView=null;
  for (const tab of document.querySelectorAll("nav button:not(#addPage)")) {
    tab.setAttribute("aria-pressed",String((tab.dataset.page || tab.id) === pageName()));
  }
  el("position").value = position().name;
  el("volume").value = pagePrefs().volume || "";
  el("picker").hidden = page !== "APP";
  if (page==="APP") el("volume").replaceChildren(new Option("Chargement…",""));
  el("unit").textContent = page !== "APP" ? position().name : pagePrefs().volume || "APP";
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
  el("volume").value = pagePrefs().volume || "";
  el("volume").onchange = () => {
    pagePrefs().volume = el("volume").value.trim().toUpperCase();
    save();
    openPage();
  };
  for (const name of Object.keys(defaults)) el(name).onclick = () => openPage(name,null);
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
      for (const flight of predictions) {
        if (flight.callsign!==live.callsign) continue;
        const note=annotations()[flight.key];
        if (note?.level && !note.reached && reached(note.level,live.altitude)) {
          note.reached=true;
          save();
          lastView=null;
        }
      }
    }
    render();
  });
  el("simulate").onclick = () => {
    const list = demos.get(scope()) || [];
    const local = position().airports[0] || "LFPG";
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
  el("position").onchange=()=>activate(el("position").value);
  let readLayout;
  el("config").onclick=()=>{
    el("title").textContent="Profil "+controlled()+" · "+pageName();
    readLayout=editor(page,columns(),filters());
    el("icao").value=controlled();
    el("newAirport").onclick=()=>{
      for (const id of ["icao","alias","ta","tl"]) el(id).value="";
      el("icao").focus();
    };
    el("alias").value=airportPrefs.alias || "";
    const transition=prefs.transitions?.[controlled()];
    el("ta").value=transition?.ta || "";
    el("tl").value=transition?.tl || "";
    el("host").value=settings.host;
    el("port").value=settings.port;
    el("protocol").value=prefs.protocol || "native";
    el("error").textContent="";
    el("dialog").showModal();
  };
  el("cancel").onclick=()=>el("dialog").close();
  el("settings").onsubmit=async event=>{
    event.preventDefault();
    try {
      const code=el("icao").value.toUpperCase();
      const create=code!==controlled();
      if (create && airports[code]) throw Error("Sélectionnez ce profil dans la liste des aéroports.");
      const alias=el("alias").value.trim().toUpperCase();
      if (alias && Object.entries(airports).some(([id,p])=>id!==code && p.alias===alias))
        throw Error("Indicatif déjà associé à un autre aéroport.");
      const ta=+el("ta").value,tl=+el("tl").value;
      if (!!ta!==!!tl || ta>tl*100) throw Error("Vérifiez la TA et le TL.");
      const {layout,filters:groups}=parseLayout(readLayout(),page==="APP",page==="SOL");
      const next={host:el("host").value.trim().replace(/^tcp:\/\//i,""),port:+el("port").value,
        selected_position:code,positions:[...settings.positions]};
      if (create) next.positions.push({name:code,airports:[code]});
      const reconnect=next.host!==settings.host || next.port!==settings.port || el("protocol").value!==(prefs.protocol || "native");
      await invoke("save_settings",{settings:next});
      settings=next;
      prefs.protocol=el("protocol").value;
      prefs.transitions ??= {};
      if (ta) prefs.transitions[code]={ta,tl,source:"manuel"};
      else delete prefs.transitions[code];
      const profile=airports[code] ??= {pages:[],last:pageName()};
      profile.alias=alias;
      let target=pagePrefs();
      if (create) {
        target=custom?{name:custom.name,type:page}:profile;
        if (custom) profile.pages.push(target);
      }
      if (JSON.stringify(layout)!==JSON.stringify(columns()) && target.heights) delete target.heights[page];
      target[page]=layout;
      if (page==="APP") target.filters=groups;
      el("dialog").close();
      activate(code);
      if (reconnect) connect();
    } catch(error) {el("error").textContent=String(error);}
  };
}
start().catch(notify);
