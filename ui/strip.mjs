import {kind,hours,departureClock,routePoints,wakeCode} from "./board.mjs";

const hhmm = ms => new Date(ms).toISOString().slice(11,16).replace(":","");
const labels = {heading:"Cap, point ou texte",code:"Transpondeur",level:"Niveau autorisé",atis:"ATIS",stand:"Parking attribué",
  runway:"Piste",coord:"Coordination",freq:"Fréquence de transfert",rule:"Régime I / V / S",wake:"Turbulence de sillage"};

export function draw(node,s,airports,notes,update,requestSSR) {
  const type = kind(s,airports);
  const rule = notes.rule || ({I:"I",Y:"I",V:"V",Z:"V",S:"S"}[s.flightRules?.[0]] || "?");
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
    cell(n,"",recorded || estimate || "····");
    n.oncontextmenu = e => { e.preventDefault(); update(key,""); };
  }
  const identity = cell(node,"identity");
  field(identity,"rule","",type+rule);
  cell(identity,"call",s.callsign,null,null,"b");
  const ssr = field(identity,"code",s.code || "SSR");
  const manual = ssr.onclick;
  ssr.title = "Demander un SSR IVAO · clic droit pour saisir ou effacer";
  ssr.oncontextmenu = e => { e.preventDefault(); manual(); };
  ssr.onclick = () => requestSSR(s,notes.rule || s.flightRules || rule,update);
  field(identity,"wake","", [s.aircraft,notes.wake || wakeCode(s.wake)].filter(Boolean).join("/") || "TYPE");
  cell(identity,"pair",[s.departure,s.arrival].join(" "));
  cell(identity,"estimate",departureClock(s),"ETD du plan de vol · UTC");
  cell(identity,"plan",[s.speed,s.level].filter(Boolean).join(" "),"Vitesse et niveau prévus");
  const route = cell(node,"routing");
  const points = cell(route,"points");
  for (const p of routePoints(s,type)) stamp(points,p.key,p.name,hhmm(p.time));
  field(route,"coord","Coordination");
  const control = cell(node,"control");
  field(control,"heading","CAP");
  field(control,"level","ALT").classList.toggle("cleared",Boolean(notes.level));
  field(control,"atis","ATIS");
  field(control,"stand","PKG");
  const times = cell(node,"times");
  for (const label of hours(type,rule)) {
    if (!label) cell(times,"blank");
    else if (label === "Transfert") {
      const transfer = cell(times,"transfer");
      stamp(transfer,"Transfert","Transfert");
      field(transfer,"freq","Fréq.");
    } else stamp(times,label,label);
  }
  const end = cell(node,"end");
  field(end,"runway","RWY");
  const date = new Date().toISOString();
  cell(end,"date",[date.slice(8,10),date.slice(5,7),date.slice(2,4)].join("\n"));
  node.title = [s.callsign,s.route,s.speed,s.level,"ETD "+departureClock(s), ...routePoints(s,type).map(p=>p.name+" "+hhmm(p.time))].filter(Boolean).join(" · ");
}
