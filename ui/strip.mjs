import {drawHand} from "./hand.mjs";
import {highestFiled} from "./board.mjs";
import {openMenu,historyFor} from "./clearances.mjs";
import {kind,hours,departureClock,routePoints,wakeCode} from "./board.mjs";

const hhmm = ms => new Date(ms).toISOString().slice(11,16).replace(":","");
const labels = {heading:"Cap, point ou texte",code:"Transpondeur",level:"Niveau autorisé",atis:"ATIS",stand:"Parking attribué",
  runway:"Piste",coord:"Coordination",freq:"Fréquence de transfert",rule:"Régime I / V / S",wake:"Turbulence de sillage"};

export function draw(node,s,airports,notes,update,requestSSR) {
  if (s.hand) return drawHand(node,s,notes,update);
  const type = kind(s,airports);
  const rule = notes.rule || ({I:"I",Y:"I",V:"V",Z:"V",S:"S"}[s.flightRules?.[0]] || "?");
  node.dataset.type=type;
  const vfr = rule === "V" || rule === "S";
  node.classList.toggle("vfr",vfr);
  function cell(parent,cls,value,title,action,tag="span") {
    const n = document.createElement(action ? "button" : tag);
    n.className = cls;
    n.textContent = value || "";
    if (title) n.title = title;
    if (action) n.onclick = action;
    parent.append(n);
    return n;
  }
  function field(parent,key,placeholder,display) {
    return cell(parent,key,display || notes[key] || placeholder,labels[key],()=>{
      const dialog = document.getElementById("edit");
      const input = document.getElementById("entry");
      document.getElementById("fieldName").textContent = s.callsign+" · "+labels[key];
      input.value = notes[key] || "";
      input.pattern = key === "code" ? "[0-7]{4}" : key === "rule" ? "[IVSivs]?" : ".*";
      dialog.returnValue = "";
      dialog.onclose = () => {
        if (dialog.returnValue === "ok") update(key,input.value.trim().toUpperCase());
      };
      dialog.showModal();
      input.select();
    });
  }
  function stamp(parent,key,label,estimate) {
    const recorded = notes[key];
    const n = cell(parent,"stamp"+(recorded ? " actual" : ""),null,
      label+(estimate ? " · estimée "+estimate+"Z" : "")+" · clic pour horodater, clic droit pour effacer",
      ()=>update(key,hhmm(Date.now())));
    const short = {"Mise en route":"MER","1er contact":"1er CT","Décollage":"Déc.","Atterrissage":"Att.","Roulage":"Roul.","Transfert":"TRF","Parking":"Park."};
    cell(n,"",estimate ? label : short[label] || label);
    if (estimate) {
      const clock = cell(n,"passage");
      const time = recorded || estimate;
      cell(clock,"hour",time.slice(0,2));
      cell(clock,"minute",time.slice(2));
    } else cell(n,"",recorded || "····");
    n.oncontextmenu = e => { e.preventDefault(); update(key,""); };
  }
  function choice(parent,key,label) {
    const n = cell(parent,key,notes[key] || label,labels[key] || "Vitesse autorisée",()=>openMenu(n,key,s,notes,update));
    if (key!=="runway") {
      n.classList.add("clearances");
      n.replaceChildren();
      for (const old of historyFor(notes,key)) {
        cell(n,old.reached ? "ring reached" : "superseded",old.label);
      }
      const active=key==="level" && notes.level ? (notes.reached ? "ring reached" : "ring") : "current";
      cell(n,active,notes[key] || label);
    }
    return n;
  }
  const identity = cell(node,"identity");
  field(identity,"rule","",type+rule);
  const call=cell(identity,"call",s.callsign,"Aurora · Assume / Release",()=>openMenu(call,"call",s,notes,update));
  const ssr = field(identity,"code",s.code || "SSR");
  const manual = ssr.onclick;
  ssr.title = "Demander un SSR IVAO · clic droit pour saisir ou effacer";
  ssr.oncontextmenu = e => { e.preventDefault(); manual(); };
  ssr.onclick = () => requestSSR(s,notes.rule || s.flightRules || rule,update);
  const wake=field(identity,"wake","");
  wake.replaceChildren();
  cell(wake,"aircraft",s.aircraft || "TYPE");
  cell(wake,"wtc",notes.wake || wakeCode(s.wake) || "—");
  cell(identity,"fpl-id",String(s.fplId ?? "").replace(/\D/g,"").slice(-5),"FPL ID");
  cell(identity,"phase",s.stripState || "EVL");
  cell(identity,"printed",Number.isFinite(s.printed)?hhmm(s.printed):"","Impression UTC");
  choice(identity,"speed","VIT");
  const pair=cell(identity,"pair");
  cell(pair,"adep",s.departure);
  cell(pair,"ades",s.arrival);
  const level=String(s.level || "").replace(/^(FL|F)(?=\d)/i,"").split(/[ /]/)[0];
  const eobt=s.eobt?.replace(":","") || departureClock(s);
  const estimate=cell(identity,"estimate","","EOBT UTC · premier niveau de croisière");
  cell(estimate,"eobt",eobt);
  cell(estimate,"cruise",level);
  cell(identity,"plan",highestFiled(s.filedLevel ?? s.level,s.filedRoute ?? s.route),"Niveau maximal déposé");
  const route = cell(node,"routing");
  const points = cell(route,"points");
  const routeCells=routePoints(s,type).map(p=>({...p,estimate:Number.isFinite(s.estimates?.[p.key] ?? p.time)?hhmm(s.estimates?.[p.key] ?? p.time):"----"}));
  for (const p of routeCells) {
    stamp(points,p.key,p.name,p.estimate);
    if (typeof p.procedure==="string" && p.procedure) {
      const button=points.lastElementChild;
      button.title=p.procedure+" · "+button.title;
      button.classList.add("procedure");
    }
  }
  const coord=document.createElement("input");
  coord.className="coord";
  coord.placeholder="Coordination";
  coord.value=notes.coord || "";
  coord.maxLength=60;
  coord.onkeydown=e=>{
    if (e.key==="Escape") coord.value=notes.coord || "";
    if (["Enter","Escape"].includes(e.key)) coord.blur();
  };
  coord.onfocus=()=>{node.draggable=false;};
  coord.onblur=()=>{
    node.draggable=true;
    if (coord.value!==(notes.coord || "")) setTimeout(()=>update("coord",coord.value),0);
  };
  route.append(coord);
  const control = cell(node,"control");
  choice(control,"heading","CAP");
  choice(control,"level","ALT");
  field(control,"atis",s.transition?.revision || "ATIS");
  const stand=cell(control,"stand",notes.stand || "PKG","Postes · "+s.airport,()=>openMenu(stand,"stand",s,notes,update));
  const times = cell(node,"times");
  times.classList.toggle("app-only",!!s.appOnly);
  const slots=s.appOnly ? ["CTC","Transfert"] : hours(type,rule);
  for (const label of slots) {
    if (!label) cell(times,"blank");
    else if (label === "Transfert") {
      const transfer = cell(times,"transfer");
      stamp(transfer,"Transfert","Transfert");
      const freq=cell(transfer,"freq",notes.freq || s.nextFrequency || "Fréq.",notes.station ? "Transfert · "+notes.station : s.next ? "Next ATC Aurora · "+s.next : "Contrôleurs adjacents",()=>openMenu(freq,"freq",s,notes,update));
    } else stamp(times,label,label);
  }
  const end = cell(node,"end");
  choice(end,"runway","RWY");
  const date = s.stripDate || new Date(s.printed ?? Date.now()).toISOString();
  cell(end,"date",[date.slice(8,10),date.slice(5,7),date.slice(2,4)].join("\n"));
  node.title = [s.callsign,s.route,s.speed,s.level,"ETD "+departureClock(s), ...routeCells.map(p=>p.name+" "+p.estimate)].filter(Boolean).join(" · ");
}
