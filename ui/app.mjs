import { arrange, fits, rows, columns } from "./board.mjs";

const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;
const el = id => document.getElementById(id);
const strips = new Map();
let settings, layout, visible, session = 0;
let layoutWrite = Promise.resolve();
const notify = error => { el("notice").textContent = String(error); };
const position = () => settings.positions.find(p => p.name === settings.selected_position);

function saveLayout() {
  const snapshot = Object.fromEntries(layout);
  layoutWrite = layoutWrite.then(() => invoke("save_layout", { layout: snapshot })).catch(notify);
}
function gridPosition(node, row, column, span = 1) {
  node.style.gridRow = String(row + 1);
  node.style.gridColumn = (column + 1) + " / span " + span;
}
function placeStrip(id, proposal) {
  const others = [...visible].filter(([key]) => key !== id).map(([, p]) => p);
  if (!fits(proposal, others)) return notify("Emplacement indisponible");
  layout.set(id, proposal);
  notify("");
  render(true);
}
function render(dirty = false) {
  const result = arrange(strips, layout, position().airports);
  visible = result.visible;
  if (result.changed || dirty) saveLayout();
  el("overflow").textContent = result.overflow ? "Vols en attente de place : " + result.overflow : "";
  for (const card of el("board").querySelectorAll(".strip")) card.remove();
  for (const [id, p] of visible) {
    const s = strips.get(id);
    const card = document.createElement("button");
    card.className = "strip";
    card.draggable = true;
    gridPosition(card, p.row, p.column, p.span);
    const detail = [s.departure + " → " + s.arrival, s.aircraft, s.level].filter(Boolean).join("   ");
    for (const [tag, value] of [["b", id], ["span", detail], ["small", s.route]]) {
      const field = document.createElement(tag);
      field.textContent = value;
      card.append(field);
    }
    card.title = [id, detail, s.route].join("\n");
    card.ondragstart = event => {
      event.dataTransfer.setData("text/plain", id);
      event.dataTransfer.effectAllowed = "move";
    };
    card.ondblclick = () => placeStrip(id, { ...p, span: p.span === 2 ? 1 : 2 });
    el("board").append(card);
  }
}
function refreshPositions() {
  el("position").replaceChildren(...settings.positions.map(p => new Option(p.name, p.name)));
  el("position").value = settings.selected_position;
}
async function start() {
  const [stored, placements] = await invoke("load_board");
  settings = stored;
  layout = new Map(Object.entries(placements));
  refreshPositions();
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const cell = document.createElement("div");
      cell.className = "cell";
      gridPosition(cell, row, column);
      el("board").append(cell);
    }
  }
  render();
  await listen("aurora", ({ payload: [source, update] }) => {
    if (source !== session) return;
    if (update.kind === "status") { el("status").textContent = update.value; return; }
    if (update.kind === "delete") {
      strips.delete(update.value);
      render(layout.delete(update.value));
    } else {
      strips.set(update.value.callsign, update.value);
      render();
    }
  });
  el("board").ondragover = event => event.preventDefault();
  el("board").ondrop = event => {
    event.preventDefault();
    const id = event.dataTransfer.getData("text/plain");
    const previous = visible.get(id);
    if (!previous) return;
    const rect = el("board").getBoundingClientRect();
    const column = Math.min(columns - 1, Math.floor((event.clientX - rect.left) / rect.width * columns));
    const row = Math.min(rows - 1, Math.floor((event.clientY - rect.top) / rect.height * rows));
    placeStrip(id, { row, column, span: Math.min(previous.span, columns - column) });
  };
  el("simulate").onclick = () => {
    const pick = list => list[Math.floor(Math.random() * list.length)];
    const airports = position().airports.length ? position().airports : ["LFPG", "LFPO"];
    const callsign = pick(["AFR","EZY","RYR","TVF"]) + (100 + Math.floor(Math.random() * 900));
    strips.set(callsign, {callsign, departure: pick(airports), arrival: pick(airports), aircraft: pick(["A320","B738","E190"]), level: pick(["FL080","FL120","FL180"]), route: "DCT OKIPA"});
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
      render();
    } catch (error) { notify(error); selector.value = settings.selected_position; }
    finally { selector.disabled = false; }
  };
  el("config").onclick = () => {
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
      refreshPositions();
      render();
      el("dialog").close();
    } catch (error) { el("error").textContent = String(error); }
  };
}
start().catch(notify);
