const access=document.querySelector("#access"),network=document.querySelector("#network");
const roots=new Map();
let editing;
let key=location.hash.slice(1),revision=0,pending=0,queue=Promise.resolve(),gesture,dragged;
const control=node=>Number(node.dataset.control);
function problem(text) {
  network.textContent=text;
  network.hidden=!text;
}
function send(action) {
  pending++;
  queue=queue.then(async()=>{
    const result=await fetch("/action",{method:"POST",headers:{"X-Board-Key":key,"Content-Type":"application/json"},
      body:JSON.stringify(action),signal:AbortSignal.timeout(5000)});
    if (!result.ok) throw Error();
  }).catch(()=>problem("Action non confirmée. Vérifiez le tableau avant de réessayer.")).finally(()=>pending--);
}
function display(frame) {
  for (const [name,{node}] of roots) if (!(name in frame.parts)) {
    node.remove();
    roots.delete(name);
  }
  for (const [name,html] of Object.entries(frame.parts)) {
    const old=roots.get(name);
    if (old?.html===html) continue;
    const template=document.createElement("template");
    template.innerHTML=html;
    const node=template.content.firstElementChild;
    const profileScroll=old?.node.querySelector(".profile-body")?.scrollTop;
    const offsets=Array.from(old?.node.querySelectorAll(".stack") || [],s=>s.matches(".off,.top")?s.scrollTop:s.scrollHeight-s.clientHeight-s.scrollTop);
    if (old) old.node.replaceWith(node);
    else document.body.append(node);
    roots.set(name,{node,html});
    if (node.matches("dialog")) node.showModal();
    if (profileScroll!=null) node.querySelector(".profile-body").scrollTop=profileScroll;
    if (node.matches(".choices")) {
      node.style.left=Math.max(0,Math.min(parseFloat(node.style.left),innerWidth-node.offsetWidth))+"px";
      node.style.top=Math.max(0,Math.min(parseFloat(node.style.top),innerHeight-node.offsetHeight))+"px";
      const list=node.querySelector(".choices-list");
      if (list) list.scrollTop=Number(node.dataset.scroll);
    }
    node.querySelectorAll(".column").forEach(window.alignBoardColumn);
    node.querySelectorAll(".stack").forEach((s,i)=>s.scrollTop=s.matches(".off,.top")?(offsets[i] || 0):s.scrollHeight-s.clientHeight-(offsets[i] || 0));
    node.querySelectorAll(".clearances").forEach(s=>s.scrollTop=s.matches(".off,.top")?(offsets[i] || 0):s.scrollHeight);
  }
  revision=frame.id;
}
async function refresh() {
  if (!key) return;
  try {
    const response=await fetch("/frame",{headers:{"X-Board-Key":key,"X-Revision":String(revision)},signal:AbortSignal.timeout(4000)});
    if (response.status===403 || response.status===429) {
      key="";
      access.hidden=false;
      problem(response.status===429 ? "Trop d’essais. Réessayez dans une minute." : "Code incorrect. Consultez Partage actif sur le PC.");
      access.querySelector("input").select();
      return;
    }
    if (!response.ok) throw Error();
    access.hidden=true;
    if (response.status!==204) {
      const frame=await response.json();
      if (!pending && !gesture && !dragged && !editing?.isConnected) display(frame);
    }
    problem("");
  } catch {problem("Partage interrompu · reconnexion…");}
  finally {if (key) setTimeout(refresh,220);}
}
access.onsubmit=e=>{
  e.preventDefault();
  const code=access.querySelector("input").value.split("#").pop().replace(/\s/g,"");
  if (!/^[0-9]{6}$/.test(code)) return problem("Saisissez les six chiffres affichés sur le PC.");
  key=code;
  access.hidden=true;
  refresh();
};
document.addEventListener("input",e=>{
  if (e.target.matches("input[data-control]:not([type=checkbox])")) editing=e.target;
});
document.addEventListener("focusout",()=>editing=null);
document.addEventListener("change",e=>{
  const field=e.target;
  if (!field.dataset.control || field.readOnly) return;
  send({type:"change",id:control(field),value:field.value,checked:field.checked});
});
document.addEventListener("click",e=>{
  const button=e.target.closest("button[data-control]");
  if (button) {
    e.preventDefault();
    if (button.type==="submit" && button.form && !button.form.reportValidity()) return;
    send({type:"click",id:control(button)});
  } else if (e.target.id==="link") e.target.select();
  else if (!e.target.closest(".choices")) {
    const menu=document.querySelector(".choices");
    if (menu) send({type:"close",id:control(menu)});
  }
});
document.addEventListener("submit",e=>{
  if (e.target!==access) e.preventDefault();
});
document.addEventListener("contextmenu",e=>{
  const button=e.target.closest("button[data-control]");
  if (button) {e.preventDefault();send({type:"context",id:control(button)});}
});
document.addEventListener("keydown",e=>{
  const panel=document.querySelector(".choices,dialog[open]");
  if (e.key==="Escape" && panel) {
    e.preventDefault();
    document.activeElement.blur();
    send({type:"close",id:control(panel)});
  } else if (e.target.matches(".coord") && ["Escape","Enter"].includes(e.key)) {
    if (e.key==="Escape") e.target.value=e.target.defaultValue;
    e.target.blur();
  } else if (e.key==="Enter" && e.target.matches(".choices input,dialog input")) {
    e.preventDefault();
    const button=e.target.id==="draftName" ? document.getElementById("applyPage") : e.target.closest(".choices")?.querySelector("div:first-child button") ||
      e.target.form?.querySelector("button:not([type=button])");
    e.target.blur();
    button?.click();
  }
});
function drop(target,y) {
  const bay=target?.closest("footer,#board section");
  if (!bay || !dragged) return;
  const stack=bay.querySelector(".stack.off");
  if (stack) {
    const offset=Math.max(0,Math.floor((y-stack.getBoundingClientRect().top+stack.scrollTop)/76));
    return send({type:"drop",id:control(dragged),destination:control(bay),offset});
  }
  const cards=[...bay.querySelectorAll(".strip")];
  const i=cards.findIndex(s=>{const r=s.getBoundingClientRect();return y<r.top+r.height/2;});
  send({type:"drop",id:control(dragged),destination:control(bay),offset:i<0?cards.length:i});
}
document.addEventListener("dragstart",e=>{
  dragged=e.target.closest("#board .strip");
  if (dragged) e.dataTransfer.setData("text/plain","strip");
});
function highlightTrash(target) {
  document.querySelector("footer")?.classList.toggle("over",!!target?.closest("footer"));
}
document.addEventListener("dragover",e=>{
  if (!dragged) return;
  e.preventDefault();
  highlightTrash(e.target);
});
document.addEventListener("dragleave",e=>{
  if (dragged && !e.relatedTarget) highlightTrash(null);
});
document.addEventListener("pointermove",e=>{
  if (gesture?.strip) highlightTrash(document.elementFromPoint(e.clientX,e.clientY));
});
for (const event of ["drop","dragend","pointerup","pointercancel"]) {
  document.addEventListener(event,()=>highlightTrash(null));
}
document.addEventListener("drop",e=>{e.preventDefault();drop(e.target,e.clientY);dragged=null;});
document.addEventListener("dragend",()=>dragged=null);
document.addEventListener("pointerdown",e=>{
  const divider=e.target.closest(".divider");
  const strip=e.pointerType!=="mouse" && e.target.closest("#board .strip");
  if (!divider && (!strip || e.target.closest("button,input,select"))) return;
  e.preventDefault();
  gesture={divider,strip,y:e.clientY};
  e.target.setPointerCapture(e.pointerId);
  if (strip) {dragged=strip;strip.classList.add("selected");}
});
document.addEventListener("pointerup",e=>{
  if (!gesture) return;
  const {divider,strip,y}=gesture;
  if (divider) send({type:"resize",id:control(divider),value:(e.clientY-y)/divider.parentNode.parentNode.clientHeight});
  if (strip) {
    if (Math.abs(e.clientY-y)>4 || !strip.contains(document.elementFromPoint(e.clientX,e.clientY)))
      drop(document.elementFromPoint(e.clientX,e.clientY),e.clientY);
    strip.classList.remove("selected");
    dragged=null;
  }
  gesture=null;
});
document.addEventListener("pointercancel",()=>{
  if (!gesture) return;
  gesture.strip?.classList.remove("selected");
  gesture=null;dragged=null;
});
setInterval(()=>{const clock=document.getElementById("clock");if(clock)clock.textContent=new Date().toISOString().slice(11,19)+" Z";},1000);
access.hidden=!!key;
refresh();
