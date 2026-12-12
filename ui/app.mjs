import {draw} from "./strip.mjs";
import {defaults, migrateColumns, parseLayout, approach, profile, airportTargets, flights, distribute, inbound, outbound} from "./board.mjs";

const {invoke} = window.__TAURI__.core;
const {listen} = window.__TAURI__.event;
const el = id => document.getElementById(id);
const notify = error => { el("notice").textContent = String(error); };
const position = () => settings.positions.find(p => p.name === settings.selected_position);
const prefs = JSON.parse(localStorage.getItem("board-v2") || "{}");
const save = () => localStorage.setItem("board-v2", JSON.stringify(prefs));
if (migrateColumns(prefs)) save();
const utc = ms => new Date(ms).toISOString().slice(11,19);
const aurora = new Map(), demos = new Map();
let settings, session = 0, page = "LOC", predictions = [], catalogue, targets, revision = 0;
let dragging, timer, lastView;
const scope = () => JSON.stringify([page,position().name,page === "APP" && prefs.volume]);
const moves = () => prefs[scope()] ??= {};
const columns = () => prefs[page] || defaults[page];
const format = cols => cols.map(col => col.join(" | ")).join("\n");

let plans = {}, lastPlans = 0, loadingPlans = false;
async function refreshPlans() {
  if (loadingPlans || Date.now()-lastPlans < 30000) return;
  loadingPlans = true;
  try {
    plans = await invoke("ivao_plans");
    lastPlans = Date.now();
    el("ivao").textContent = "";
    render();
  } catch { el("ivao").textContent = "Flux IVAO indisponible"; }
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
const filters = () => page === "APP" ? prefs.filters || [] : [];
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

function card(s) {
  const node = document.createElement("div");
  node.className = "strip";
  node.dataset.key = s.key;
  node.draggable = true;
  const records = annotations();
  const notes = {...records[s.key]};
  const codes = prefs.assignedCodes ??= {};
  if (s.flightKey && Object.hasOwn(codes,s.flightKey)) notes.code = codes[s.flightKey];
  draw(node,s,position().airports,notes,(key,value)=>{
    if (key === "code" && s.flightKey) codes[s.flightKey] = value;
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
  const heading = document.createElement("h2");
  const title = document.createElement("b");
  title.textContent = title.title = name;
  const count = document.createElement("span");
  count.textContent = cards.length;
  heading.append(title,count);
  const stack = document.createElement("div");
  stack.className = "stack";
  stack.append(...cards.map(card));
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
  if (dragging) return;
  const traffic = predictions.map(s => {
    const f = plans[s.callsign];
    if (f && f.departure === s.departure && f.arrival === s.arrival) {
      s = {...s,...f,aircraft:f.aircraft || s.aircraft,route:f.route || s.route};
    }
    const live = aurora.get(s.callsign);
    const p = profiles.get(s.callsign);
    if (p && Date.now()-p.loaded < 180000 && p.departure === s.departure && p.arrival === s.arrival) {
      return {...s,points:p.points,flightRules:p.flightRules || s.flightRules,speed:p.speed,eobt:p.eobt,
        aircraft:p.aircraft || s.aircraft,route:p.route || s.route,level:p.level || s.level};
    }
    return live ? {...s,route:live.route || s.route,level:live.level || s.level,aircraft:live.aircraft || s.aircraft} : s;
  });
  traffic.push(...(demos.get(scope()) || []));
  const bays = distribute(columns(),traffic,moves(),Date.now(),filters());
  const view = JSON.stringify([new Date().toISOString().slice(0,10),scope(),columns(),filters(),[...bays]]);
  if (view === lastView) return;
  lastView = view;
  const board = el("board");
  const scroll = new Map(Array.from(board.querySelectorAll(".points"), n=>[n.closest(".strip").dataset.key,n.scrollLeft]));
  const stacks = new Map(Array.from(board.querySelectorAll(".stack"), n=>[n.previousElementSibling.firstChild.textContent,n.scrollHeight-n.clientHeight-n.scrollTop]));
  board.style.gridTemplateColumns = "repeat("+columns().length+",minmax(560px,1fr))";
  board.replaceChildren(...columns().map((names,index) => {
    const col = document.createElement("div");
    col.className = "column";
    const weights = {"OFF FREQ":[1,3],CIRCUIT:[3,2]};
    const ratios = names.length === 2 && page === "LOC" && weights[names[0]];
    col.style.gridTemplateRows = names.map((_,i) => "minmax(62px,"+(ratios?.[i] || 1)+"fr)").join(" ");
    col.append(...names.map(name => bay(name,bays.get(name))));
    if (filters()[index]?.length) {
      const badge = document.createElement("small");
      badge.textContent = filters()[index].join(" / ");
      col.querySelector("h2").append(badge);
    }
    return col;
  }));
  for (const stack of board.querySelectorAll(".stack")) {
    stack.scrollTop = stack.scrollHeight-stack.clientHeight-(stacks.get(stack.previousElementSibling.firstChild.textContent) || 0);
  }
  for (const n of board.querySelectorAll(".points")) n.scrollLeft = scroll.get(n.closest(".strip").dataset.key) || 0;
}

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
      const options = catalogue.filter(approach).sort((a,b)=>a.positionId.localeCompare(b.positionId));
      el("volume").replaceChildren(new Option("Choisir une approche",""),
        ...options.map(r=>new Option(r.positionId+" · "+(r.label || ""),r.positionId)));
      if (prefs.volume && !options.some(r=>r.positionId === prefs.volume)) {
        prefs.volume = "";
        save();
        if (page === "APP") { predictions = []; targets = null; el("unit").textContent = "APP"; render(); }
      }
      el("volume").value = prefs.volume || "";
    }
    if (page === "APP" && !prefs.volume) {
      el("feed").textContent = "Sélectionnez un volume iATFM";
      return;
    }
    if (!targets) {
      const result = page === "APP" ? {targets:[{id:prefs.volume}],missing:[]} :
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
      page === "LOC" && !airports.length ? "Configurez un aérodrome LOC" : ""
    ].filter(Boolean).join(" · ");
    render();
    void enrich(token,get);
  } catch (error) {
    if (token === revision) el("feed").textContent = String(error)+(predictions.length ? " · dernières prévisions conservées" : "");
  } finally {
    if (token === revision) timer = setTimeout(sync,delay);
  }
}

function openPage(next = page) {
  page = next;
  for (const name of ["LOC","APP"]) el(name).setAttribute("aria-pressed",String(page === name));
  el("picker").hidden = page !== "APP";
  el("unit").textContent = page === "LOC" ? position().name : prefs.volume || "APP";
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
  [settings] = await invoke("load_board");
  refreshPositions();
  el("volume").value = prefs.volume || "";
  el("volume").onchange = () => {
    prefs.volume = el("volume").value.trim().toUpperCase();
    save();
    openPage();
  };
  for (const name of ["LOC","APP"]) el(name).onclick = () => openPage(name);
  el("sync").onclick = () => { catalogue = targets = null; sync(); };
  el("reset").onclick = () => { el("columns").value = format(defaults[page]); };
  const tick = () => { el("clock").textContent = utc(Date.now())+" Z"; render(); };
  openPage();
  tick();
  setInterval(tick,1000);
  await listen("aurora", ({payload:[source,update]}) => {
    if (source !== session) return;
    if (update.kind === "status") { el("status").textContent = update.value; return; }
    if (update.kind === "delete") aurora.delete(update.value);
    else aurora.set(update.value.callsign,update.value);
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

  el("connect").onclick = () => {
    el("status").textContent = "Connexion…";
    invoke("connect", {session: ++session, host: settings.host, port: settings.port}).catch(notify);
  };
  el("position").onchange = async () => {
    const selector = el("position");
    selector.disabled = true;
    const next = {...settings, selected_position: selector.value};
    try {
      await invoke("save_settings", {settings: next});
      settings = next;
      openPage();
    } catch (error) { notify(error); selector.value = settings.selected_position; }
    finally { selector.disabled = false; }
  };
  el("config").onclick = () => {
    el("title").textContent = "Options "+page;
    el("hint").hidden = page !== "APP";
    el("columns").value = columns().map((col,i) =>
      (filters()[i]?.length ? "["+filters()[i].join(", ")+"] " : "")+col.join(" | ")).join("\n");
    el("host").value = settings.host;
    el("port").value = settings.port;
    el("positions").value = settings.positions.map(p => p.name + " = " + p.airports.join(", ")).join("\n");
    el("error").textContent = "";
    el("dialog").showModal();
  };
  el("cancel").onclick = () => el("dialog").close();
  el("settings").onsubmit = async event => {
    event.preventDefault();
    try {
      const {layout,filters:groups} = parseLayout(el("columns").value,page === "APP");
      const positions = el("positions").value.split("\n").filter(l => l.trim()).map(line => {
        const match = /^\s*([^=]+?)\s*=([^=]*)$/.exec(line);
        if (!match || !match[1].trim()) throw Error("Chaque position doit suivre le format NOM = LFPG, LFPO");
        return {name: match[1].trim().toUpperCase(), airports: match[2].toUpperCase().split(",").map(c => c.trim()).filter(Boolean)};
      });
      if (!positions.length) throw Error("Ajoutez au moins une position");
      if (new Set(positions.map(p => p.name)).size !== positions.length) throw Error("Les noms de position doivent être uniques");
      const next = {host: el("host").value.trim(), port: Number(el("port").value), positions,
        selected_position: positions.some(p => p.name === settings.selected_position) ? settings.selected_position : positions[0].name};
      await invoke("save_settings", {settings: next});
      settings = next;
      prefs[page] = layout;
      if (page === "APP") prefs.filters = groups;
      save();
      catalogue = null;
      refreshPositions();
      openPage();
      el("dialog").close();
    } catch (error) { el("error").textContent = String(error); }
  };
}
start().catch(notify);
