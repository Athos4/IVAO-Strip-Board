import {validateLayout,maxColumns,maxBays} from "./board.mjs";

const el=id=>document.getElementById(id);
function button(label,action) {
  const b=document.createElement("button");
  b.type="button";
  b.textContent=label;
  b.onclick=action;
  return b;
}

export function editor(columns,onEqualize) {
  const draft=structuredClone(columns);
  function paint() {
    el("more").disabled=draft.length>=maxColumns;
    el("columns").replaceChildren(...draft.map((group,i)=>{
      const panel=document.createElement("fieldset");
      const title=document.createElement("legend");
      title.textContent="Colonne "+(i+1);
      const remove=button("×",()=>{draft.splice(i,1);paint();});
      remove.title="Retirer la colonne "+(i+1);
      remove.setAttribute("aria-label",remove.title);
      panel.append(title,remove);
      group.forEach((bay,j)=>{
        const row=document.createElement("div");
        row.className="bay-fields";
        const type=document.createElement("select");
        type.setAttribute("aria-label","Type de BAY");
        type.append(...["EVL","RWY","Libre"].map(t=>new Option(t,t)));
        type.value=bay.type;
        const field=document.createElement("input");
        field.required=true;
        field.value=bay.name;
        field.placeholder="Nom de BAY";
        field.oninput=()=>bay.name=field.value;
        type.onchange=()=>{
          if (!bay.name || bay.name===bay.type) field.value=bay.name=type.value;
          bay.type=type.value;
          options.hidden=bay.type==="RWY";
        };
        const filter=document.createElement("input");
        filter.placeholder="Filtre facultatif";
        filter.value=bay.filter;
        filter.oninput=()=>bay.filter=filter.value;
        const drop=button("×",()=>{group.splice(j,1);paint();});
        drop.title="Retirer la BAY "+(j+1);
        drop.setAttribute("aria-label",drop.title);
        filter.className="bay-filter";
        const options=document.createElement("aside");
        options.hidden=bay.type==="RWY";
        const label=document.createElement("label");
        const grid=document.createElement("input");
        grid.type="checkbox";
        grid.checked=!!bay.grid;
        grid.onchange=()=>{bay.grid=grid.checked;delete bay.slots;};
        label.append(grid,"Grille");
        const magnet=document.createElement("select");
        magnet.setAttribute("aria-label","Aimant");
        for (const [value,text] of [["bottom","Bas"],["top","Haut"],["off","Désactivé"]])
          magnet.append(new Option("Aimant · "+text,value));
        magnet.value=bay.magnet || "bottom";
        magnet.onchange=()=>bay.magnet=magnet.value;
        options.append(label,magnet);
        row.append(type,field,drop,filter,options);
        panel.append(row);
      });
      if (group.length<maxBays) panel.append(button("+ BAY",()=>{
        const first=!draft.flat().length;
        group.push({type:first?"EVL":"Libre",name:first?"EVL":"",filter:""});
        paint();
      }));
      return panel;
    }));
  }
  el("equalize").textContent="Réinitialiser les hauteurs";
  el("equalize").onclick=()=>{
    for (const bay of draft.flat()) delete bay.slots;
    onEqualize();
    el("equalize").textContent="Hauteurs égalisées · enregistrer";
  };
  el("more").onclick=()=>{draft.push([]);paint();};
  el("reset").onclick=()=>{draft.length=0;paint();};
  paint();
  return ()=>validateLayout(draft.map(col=>col.map(b=>({...b,name:b.name.trim(),filter:b.filter.trim().toUpperCase()}))));
}

export function resizeColumn(col,group,weights,onDrag) {
  const types=group.map(b=>b.type);
  const grid=i=>group[i].grid && types[i]!=="RWY";
  const pitch=76, header=23;
  const height=n=>header+n*pitch;
  const slots=h=>Math.max(1,Math.floor((h-header)/pitch));
  const rows=[...col.children];
  function apply() {
    const tracks=types.map((name,i)=>name==="RWY" ?
      "calc(25px + var(--strip-height))" :
      grid(i) && group[i].slots ? height(group[i].slots)+"px" : "minmax(48px,"+(weights[i] || 1)+"fr)");
    col.dataset.baseTracks=tracks.join("|");
    col.style.gridTemplateRows=tracks.join(" ");
  }
  apply();
  const initial=rows.map(r=>r.offsetHeight);
  group.forEach((b,i)=>{if(grid(i) && !b.slots) b.slots=slots(initial[i]);});
  apply();
  function align() {
    col.dataset.tracks=JSON.stringify(group.map((b,i)=>b.type==="RWY" ? "RWY" : grid(i)?b.slots:0));
    window.alignBoardColumn(col);
  }
  align();
  rows.forEach((row,i)=>{
    let a=i-1;
    while (a>=0 && types[a]==="RWY") a--;
    if (a<0 || types[i]==="RWY") return;
    const grip=document.createElement("div");
    grip.className="divider";
    grip.title="Ajuster les hauteurs";
    row.append(grip);
    function adjust(sizes,dy) {
      const snapped=grid(i)||grid(a);
      const min=j=>grid(j)?height(1):48;
      const lo=min(a)-sizes[a],hi=sizes[i]-min(i);
      const delta=snapped ? pitch*Math.max(Math.ceil(lo/pitch),Math.min(Math.floor(hi/pitch),Math.round(dy/pitch)))
        : Math.max(lo,Math.min(hi,dy));
      weights.splice(0,weights.length,...sizes);
      weights[a]+=delta;
      weights[i]-=delta;
      for (const j of [a,i]) if (grid(j)) group[j].slots=slots(weights[j]);
      apply();
      align();
    }
    grip.addEventListener("board-resize",event=>{
      adjust(rows.map(r=>r.getBoundingClientRect().height),event.detail*col.clientHeight);
      onDrag(false);
    });
    grip.onpointerdown=e=>{
      e.preventDefault();
      onDrag(true);
      grip.setPointerCapture(e.pointerId);
      const sizes=rows.map(r=>r.getBoundingClientRect().height);
      grip.onpointermove=event=>adjust(sizes,event.clientY-e.clientY);
      grip.onlostpointercapture=()=>{grip.onpointermove=null;onDrag(false);};
    };
  });
}
