import {kind,hours} from "./board.mjs";

const el=id=>document.getElementById(id);
const today=()=>new Date().toISOString().slice(0,10);
const clock=()=>new Date().toISOString().slice(11,16).replace(":","");
const fields=["movement","rule","callsign","aircraft","day","departure","arrival","runway","code","coord","level","atis"];

export function editHand(current,traffic,airport,commit,focus) {
  const dialog=el("handDialog"), form=el("handForm"), source=el("handSource");
  const input=name=>form.elements.namedItem(name);
  el("handTitle").textContent=current?"Modifier la strip manuscrite":"Nouvelle strip manuscrite";
  source.value="";
  el("handResult").textContent="";
  el("handBlank").hidden=!!current;
  el("handBlank").onclick=()=>{
    dialog.close();
    commit({inline:true,movement:"D",rule:"I",day:today(),callsign:"",departure:"",arrival:"",aircraft:"",fixes:Array.from({length:5},()=>({name:"",time:""}))});
  };
  const fixes=el("handFixes");
  fixes.replaceChildren();
  for (let i=0;i<5;i++) {
    const label=document.createElement("label");
    label.textContent="Balise "+(i+1);
    const fix=document.createElement("input"), time=document.createElement("input");
    fix.name="fix"+i;
    fix.maxLength=10;
    time.name="pass"+i;
    time.placeholder="HHMM";
    time.maxLength=4;
    time.inputMode="numeric";
    time.pattern="(?:[01][0-9]|2[0-3])[0-5][0-9]";
    time.setAttribute("aria-label","Passage "+(i+1)+" UTC");
    label.append(fix,time);
    fixes.append(label);
  }
  function fill(data) {
    for (const key of fields) input(key).value=data[key] || "";
    for (let i=0;i<5;i++) {
      input("fix"+i).value=data.fixes?.[i]?.name || "";
      input("pass"+i).value=data.fixes?.[i]?.time || "";
    }
  }
  const initial=current || {movement:"D",rule:"I",day:today(),departure:airport};
  fill(initial);
  function populate(s) {
    fill({...initial,callsign:s.callsign,aircraft:s.aircraft,departure:s.departure,arrival:s.arrival,
      movement:kind(s,[airport]),rule:({I:"I",Y:"I",V:"V",Z:"V",S:"S"})[s.flightRules?.[0]] || "I"});
  }
  source.oninput=()=>{
    const query=source.value.trim().toUpperCase();
    const found=traffic.find(s=>s.callsign===query);
    el("handResult").textContent=!query?"":found?"Vol trouvé · "+query:"Aucun vol correspondant";
    if (found) populate(found);
    else fill(initial);
  };
  source.onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();input("callsign").focus();}};
  const changed=new Set();
  for (const key of ["movement","rule","departure","arrival","aircraft"]) input(key).onchange=()=>changed.add(key);
  input("callsign").onchange=()=>{
    if (current) return;
    const match=traffic.find(s=>s.callsign===input("callsign").value.trim().toUpperCase());
    if (match) {
      // Preserve entries already written before typing the callsign.
      const data={...match,movement:kind(match,[airport]),rule:({I:"I",Y:"I",V:"V",Z:"V",S:"S"})[match.flightRules?.[0]] || "I"};
      for (const key of ["aircraft","departure","arrival","movement","rule"]) {
        if (!changed.has(key)) input(key).value=data[key] || "";
      }
    }
  };
  el("handCancel").onclick=()=>dialog.close();
  form.onsubmit=e=>{
    e.preventDefault();
    const read=k=>input(k).value.trim().toUpperCase();
    const data=Object.fromEntries(fields.map(k=>[k,read(k)]));
    data.fixes=Array.from({length:5},(_,i)=>({name:read("fix"+i),time:read("pass"+i)}));
    dialog.close();
    commit(data);
  };
  dialog.showModal();
  (current?input(focus || "callsign"):source).focus();
}

export function drawHand(node,s,notes,update) {
  node.classList.add("hand");
  const h=s.hand;
  function button(parent,text,title,action) {
    const b=document.createElement("button");
    b.type="button";
    b.textContent=text;
    b.title=title;
    b.onclick=action;
    parent.append(b);
    return b;
  }
  function entry(parent,key,title,value,maxLength) {
    const n=document.createElement("input");
    n.className="ink-entry";
    n.placeholder=title;
    n.title=title;
    n.dataset.field=key;
    n.setAttribute("aria-label",title);
    n.maxLength=maxLength;
    n.value=value || "";
    n.onfocus=()=>node.draggable=false;
    n.onkeydown=e=>{
      if (e.key==="Escape") n.value=value || "";
      if (["Enter","Escape"].includes(e.key)) n.blur();
    };
    n.onblur=()=>node.draggable=true;
    n.onchange=()=>{
      const v=n.value.trim().toUpperCase();
      if (v && ((key==="code" && !/^[0-7]{4}$/.test(v)) ||
          ((key.startsWith("pass") || key.startsWith("hour:")) && !/^(?:[01]\d|2[0-3])[0-5]\d$/.test(v)))) {
        n.value=value || "";
        return;
      }
      if (v!==(value || "")) key.startsWith("hour:") ? update(key.slice(5),v) : update("ink",{key,value:v});
    };
    parent.append(n);
    return n;
  }
  const type=document.createElement("div");
  type.className="ink-pair";
  node.append(type);
  for (const [key,choices] of [["movement","DATL"],["rule","IVS"]]) {
    const select=document.createElement("select");
    select.setAttribute("aria-label",key==="rule"?"Régime":"Mouvement");
    for (const choice of choices) select.add(new Option(choice,choice));
    select.value=h[key];
    select.onchange=()=>update("ink",{key,value:select.value});
    type.append(select);
  }
  entry(node,"callsign","Callsign",h.callsign,16).classList.add("hand-call");
  entry(node,"aircraft","Type avion",h.aircraft,10);
  const pair=document.createElement("div");
  pair.className="ink-pair";
  node.append(pair);
  entry(pair,"departure","ADEP",h.departure,4);
  entry(pair,"arrival","ADES",h.arrival,4);
  const date=entry(node,"day","Date UTC",h.day,10);
  date.type="date";
  entry(node,"runway","Piste",h.runway,6);
  for (const [key,title,length] of [["code","SSR",4],["coord","Coordination",40],["level","Altitude",8],["atis","ATIS",3]])
    entry(node,key,title,h[key],length);
  const block=document.createElement("div");
  block.className="hand-hours";
  node.append(block);
  const labels=s.appOnly?["CTC","Transfert"]:hours(h.movement,h.rule);
  for (const label of labels) {
    const slot=document.createElement("div");
    block.append(slot);
    if (!label) continue;
    const short=({"Mise en route":"MER","1er contact":"CTC","Contact":"CTC","Transfert":"TRF","Décollage":"DÉC","Atterrissage":"ATT","Roulage":"RLG","Parking":"PKG"})[label] || label;
    const line=document.createElement("div");
    slot.append(line);
    const b=button(line,short,label+" · heure UTC",()=>update(label,clock()));
    entry(line,"hour:"+label,"HHMM",notes[label],4);
    b.oncontextmenu=e=>{e.preventDefault();update(label,"");};
    if (label==="Transfert") entry(slot,"frequency","Fréq.",h.frequency,7);
  }
  const route=document.createElement("div");
  route.className="hand-route";
  node.append(route);
  h.fixes.forEach(({name,time},i)=>{
    const point=document.createElement("div");
    entry(point,"fix"+i,"Balise",name,10);
    entry(point,"pass"+i,"HHMM",time,4);
    route.append(point);
  });
  const grip=document.createElement("span");
  grip.className="ink-grip";
  grip.title="Déplacer la strip";
  grip.textContent="⠿";
  node.append(grip);
}
