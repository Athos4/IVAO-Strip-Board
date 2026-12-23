import {defaults,maxColumns,maxBays} from "./board.mjs";

const el=id=>document.getElementById(id);
function button(label,action) {
  const b=document.createElement("button");
  b.type="button";
  b.textContent=label;
  b.onclick=action;
  return b;
}

export function editor(type,columns,filters) {
  let draft;
  function reset(layout,groups=[]) {
    draft=layout.map((names,i)=>({names:[...names],fixes:(groups[i] || []).join(", ")}));
    paint();
  }
  function paint() {
    el("more").disabled=draft.length>=maxColumns;
    el("columns").replaceChildren(...draft.map((group,i)=>{
      const {names}=group;
      const panel=document.createElement("fieldset");
      const title=document.createElement("legend");
      const home=names.includes("EVL");
      title.textContent=home?"EVL":"Colonne "+(i+1);
      panel.append(title);
      if (!home) panel.append(button("Retirer la colonne",()=>{draft.splice(i,1);paint();}));
      if (type==="APP" && !home) {
        const input=document.createElement("input");
        input.placeholder="Points de route";
        input.value=group.fixes;
        input.oninput=()=>group.fixes=input.value;
        panel.append(input);
      }
      names.forEach((name,j)=>{
        const row=document.createElement("div");
        const field=document.createElement("input");
        field.required=true;
        field.value=name;
        field.placeholder="Nom de BAY";
        field.pattern=/[^\|\[\]]+/.source;
        field.oninput=()=>names[j]=field.value;
        row.append(field);
        if (name==="EVL") field.readOnly=true;
        else row.append(button("×",()=>{names.splice(j,1);paint();}));
        panel.append(row);
      });
      if (names.length<maxBays) {
        panel.append(button("+ BAY",()=>{names.push("");paint();}));
        if (type!=="SOL" && !draft.some(g=>g.names.includes("RUNWAY")))
          panel.append(button("+ RUNWAY",()=>{names.push("RUNWAY");paint();}));
      }
      return panel;
    }));
  }
  el("more").onclick=()=>{draft.push({names:[],fixes:""});paint();};
  el("reset").onclick=()=>reset(defaults[type]);
  reset(columns,filters);
  return ()=>draft.map(({names,fixes})=>{
    if (!names.length) throw Error("Ajoutez une BAY ou retirez la colonne vide.");
    return (fixes.trim()?"["+fixes+"] ":"")+names.join("|");
  }).join("\n");
}

export function resizeColumn(col,names,weights,onDrag) {
  const rows=[...col.children];
  function apply() {
    col.style.gridTemplateRows=names.map((name,i)=>name==="RUNWAY" ?
      "calc(25px + var(--strip-height))" : "minmax(48px,"+(weights[i] || 1)+"fr)").join(" ");
  }
  apply();
  rows.forEach((row,i)=>{
    const a=names[i-1]==="RUNWAY"?i-2:i-1;
    if (a<0 || names[i]==="RUNWAY") return;
    const grip=document.createElement("div");
    grip.className="divider";
    grip.title="Ajuster les hauteurs";
    row.append(grip);
    function adjust(sizes,dy) {
      const delta=Math.max(48-sizes[a],Math.min(sizes[i]-48,dy));
      weights.splice(0,weights.length,...sizes);
      weights[a]+=delta;
      weights[i]-=delta;
      apply();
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
