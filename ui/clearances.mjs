import sids from "./sids.mjs";
import fields from "./airfields.mjs";
import runways from "./runways.mjs";

export function departureSids(flight,runway) {
  const entries=sids[flight.departure];
  if (!entries || !runway) return [];
  const end=runway.toUpperCase().replace(/^RWY?/,"");
  const route=String(flight.filedRoute || flight.route || "").toUpperCase().split(/\s+/);
  const point=route.map(token=>token.split("/")[0]).find(token=>
    token!==flight.departure && token!==flight.arrival && token!=="DCT" &&
    !/^(?:SID|STAR|IFR|VFR|RWY?\d{2}[LRC]?|(?:N\d{4}|K\d{4}|M\d{3})(?:[FA]\d{3}|[SM]\d{4}|VFR)|[A-Z]{2,5}\d[A-Z]|[A-Z]{1,2}\d{1,4})$/.test(token) &&
    /^[A-Z0-9]{2,5}$/.test(token));
  if (!point) return [];
  return [...new Set(entries.filter(([rwy,fix])=>fix===point &&
    (rwy===end || rwy==="ALL" || (rwy.endsWith("B") && [rwy.slice(0,-1)+"L",rwy.slice(0,-1)+"R"].includes(end))))
    .map(([, ,name])=>name))].sort();
}

export function stationFor(airport,stations) {
  const sources = stations.map(s=>({...s,text:s.lines.join(" ").toUpperCase()}))
    .filter(s=>s.id?.startsWith(airport+"_") || s.text.includes(" "+airport+" "))
    .sort((a,b)=>rank(a)-rank(b));
  function rank(s) {
    return (s.id.startsWith(airport+"_") ? 0 : 10) +
      (s.id.endsWith("_ATIS") ? 0 : s.id.endsWith("_TWR") ? 1 : 2);
  }
  for (const s of sources) {
    const ta = Number(s.text.match(/\b(?:TA|TRANSITION ALTITUDE)\s*[:=]?\s*([\d,]{4,6})/)?.[1]?.replace(",",""));
    const tl = Number(s.text.match(/\b(?:TL|TRL|TRANSITION LEVEL)\s*[:=]?\s*(?:FL\s*)?(\d{2,3})\b/)?.[1]);
    if (ta > 0 && tl*100 >= ta) return {ta,tl,revision:s.revision,source:s.id};
  }
  return {revision:sources[0]?.revision};
}

export function aerodrome(airports,s) {
  return airports.find(a=>a===(s.label==="ETA" ? s.arrival : s.departure)) ||
    airports.find(a=>a===s.arrival) || airports[0] || s.departure;
}
export const runwayEnds = airport => (runways[airport] || []).flat().sort();
export const runwayCount = airport => runways[airport]?.length || 1;
export const headings = Array.from({length:72},(_,i)=>String((i+1)*5).padStart(3,"0")+"°");
export const speeds = Array.from({length:15},(_,i)=>String(160+i*10));
export const nearest = track => headings[(Math.round(track/5)+71)%72];

export function levels({ta,tl}) {
  if (!ta || !tl || ta > tl*100) return [];
  const feet = new Set(Array.from({length:60},(_,i)=>(i+1)*1000));
  feet.add(ta);
  feet.add(tl*100);
  return [...feet].sort((a,b)=>b-a).map(ft=>({
    label:ft<=ta ? String(ft) : "FL"+String(ft/100).padStart(3,"0"),
    disabled:ft>ta && ft<tl*100
  }));
}
export function reached(level,altitude) {
  if (!Number.isFinite(altitude) || !/^(?:FL\d{2,3}|\d{4,5})$/.test(level)) return false;
  const target = level.startsWith("FL") ? Number(level.slice(2))*100 : Number(level);
  return Math.abs(target-altitude)<=100;
}
export function historyFor(notes,key) {
  return notes.history?.[key] ?? (key==="level" && notes.previous ? [notes.previous] : []);
}

export function assignClearance(notes,key,value,altitude) {
  const prior = notes[key];
  if (prior === value) return;
  if (prior) {
    const history = historyFor(notes,key);
    const attained = key==="level" && (notes.reached || reached(prior,altitude));
    (notes.history ??= {})[key] = [...history,{label:prior,reached:attained}];
    if (key==="level") delete notes.previous;
  }
  if (key==="level") notes.reached = reached(value,altitude);
  notes[key] = value;
}

export function adjacent(airport,own,controllers) {
  const fir=fields[airport]?.fir;
  return controllers.filter(({id})=>id!==own && !/_(OBS|ATIS)$/.test(id) &&
    (id.startsWith(airport+"_") || (fir && id.startsWith(fir+"_") && /_(CTR|ACC)$/.test(id))));
}

export function resetClearance(notes,key) {
  delete notes[key];
  if (notes.history) delete notes.history[key];
  if (key==="level") { delete notes.reached; delete notes.previous; }
}

export function openMenu(anchor,key,s,notes,update) {
  document.querySelector(".choices")?.remove();
  const menu = document.createElement("div");
  menu.className = "choices";
  menu.style.setProperty("--paper",getComputedStyle(anchor.closest(".strip")).backgroundColor);
  menu.popover = "auto";
  document.body.append(menu);
  function close() { menu.hidePopover(); menu.remove(); }
  menu.ontoggle = e=>{ if(e.newState==="closed") menu.remove(); };
  function choose(value) { close(); update(key,value); }
  function button(parent,label,action) {
    const b = document.createElement("button");
    b.textContent = label;
    b.onclick = action || (()=>choose(label));
    parent.append(b);
    return b;
  }
  function row() {
    const line=document.createElement("div");
    menu.append(line);
    return line;
  }
  const top=row();
  if (!["runway","call","freq"].includes(key)) {
    const pencil=button(top,"✎",()=>{
      const input=document.createElement("input");
      input.placeholder="Texte libre";
      input.maxLength=16;
      input.value=notes[key] || "";
      top.replaceChildren(input);
      button(top,"✓",()=>choose(input.value.trim().toUpperCase()));
      input.onkeydown=e=>{if(e.key==="Enter") choose(input.value.trim().toUpperCase());};
      input.focus();
      input.select();
    });
    pencil.title="Texte libre";
  }
  if (key!=="call") button(top,"Effacer",()=>choose(""));
  if (["heading","speed","level"].includes(key)) button(top,"Reset",()=>{close();update("reset",key);});
  if (key==="freq") {
    menu.style.width="214px";
    row().textContent="Transfert immédiat via Aurora";
  }
  const list=row();
  list.className="choices-list";
  const values=key==="call" ? ["Assume","Release"] :
    key==="freq" ? s.adjacent.map(({id,frequency})=>({label:id+" "+frequency,value:{id,frequency}})) :
    key==="stand" ? (fields[s.airport]?.stands || []).filter(g=>!s.occupied.includes(g)).sort((a,b)=>a.localeCompare(b,"fr",{numeric:true})) :
    key==="heading" ? headings : key==="speed" ? speeds :
    key==="level" ? levels(s.transition) : runwayEnds(s.airport);
  const target=key==="heading" && Number.isFinite(s.heading) ? nearest(s.heading) :
    notes[key] || (key==="level" ? String(s.transition.ta) : "220");
  let center;
  for (const item of values) {
    const label=item.label || item;
    const b=button(list,label,()=>choose(item.value || label));
    b.disabled=!!item.disabled;
    if (label===notes[key]) b.className="selected";
    if (label===target) { center=b; b.classList.add("target"); }
  }
  if (key==="level") {
    const info=row();
    const {ta,tl,source}=s.transition;
    info.textContent=ta ? "TA "+ta+" · FL"+tl+" · "+source : "TA/TL absents · Options";
  }
  if (key==="stand" && !values.length) list.textContent="Aucun poste connu · "+s.airport;
  if (key==="freq" && !values.length) list.textContent="Aucun contrôleur voisin";
  if (key==="runway" && !values.length) list.textContent="Aucune piste publiée · "+(s.airport || "—");
  if (key==="heading" && anchor.closest(".strip")?.dataset.type==="D") {
    const available=departureSids(s,notes.runway);
    if (available.length) {
      const group=row();
      group.className="sid-options";
      for (const sid of available) button(group,sid);
    }
  }
  const extra=key==="heading" ? ["ILS","RNP","VOR","NDB"] : key==="speed" ? ["mLisse","mApp"] : [];
  if (extra.length) {
    const bottom=row();
    for(const label of extra) button(bottom,label);
  }
  menu.showPopover();
  const rect=anchor.getBoundingClientRect();
  menu.style.left=Math.max(2,Math.min(innerWidth-menu.offsetWidth-2,rect.left+rect.width/2-menu.offsetWidth/2))+"px";
  menu.style.top=Math.max(2,Math.min(innerHeight-menu.offsetHeight-2,rect.top+rect.height/2-menu.offsetHeight/2))+"px";
  if (center) {
    const gap=Math.max(0,(list.clientHeight-center.offsetHeight)/2);
    list.style.paddingBlock=gap+"px";
    list.scrollTop=center.offsetTop-gap;
  }
}

export function encodeAltitude(value) {
  if (!value) return "";
  const fl=value.startsWith("FL") ? Number(value.slice(2)) : Number(value)/100;
  if (!Number.isInteger(fl) || fl<0 || fl>999) throw Error("Niveau non représentable dans Aurora");
  return String(fl).padStart(3,"0");
}

export function decodeAltitude(value,ta=5000) {
  if (!/^\d{1,3}$/.test(value)) return value;
  const feet=Number(value)*100;
  return feet<=(ta || 5000) ? String(feet) : "FL"+value.padStart(3,"0");
}

export function syncClearances(notes,live,ta) {
  let changed=false;
  for (const [field,raw] of Object.entries(live.clearances || {})) {
    if (raw==null || !["heading","level","speed","stand"].includes(field)) continue;
    let value=String(raw).trim();
    if (field==="level") value=decodeAltitude(value,ta);
    if (field==="speed") value=value==="FAS"?"mApp":value==="MIN"?"mLisse":value;
    if (field==="heading") {
      const match=value.match(/^(\S+) (?:RWY?)?(\d{2}[LRC]?)$/);
      if (match) {
        value=match[1];
        if (notes.runway!==match[2]) { notes.runway=match[2]; changed=true; }
      }
      if (/^\d{1,3}$/.test(value)) value=value.padStart(3,"0")+"°";
    }
    if ((notes[field] || "")===value) continue;
    if (field==="stand") notes.stand=value;
    else assignClearance(notes,field,value,live.altitude);
    changed=true;
  }
  if (notes.level && !notes.reached && reached(notes.level,live.altitude)) {
    notes.reached=true;
    changed=true;
  }
  return changed;
}

export function formatFrequency(value) {
  const n=Number(value);
  return n>0 && Number.isFinite(n) ? (n>=100000?n/1000:n).toFixed(3) : value;
}
