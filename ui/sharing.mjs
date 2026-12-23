const el=id=>document.getElementById(id);
const interactive="button,input,select,.strip,section,.divider,dialog,.choices";
const ids=new WeakMap();
let sequence=0;
function identify(node) {
  if (!ids.has(node)) ids.set(node,++sequence);
  return ids.get(node);
}

// Only controls from the current view can be addressed by a remote action.
export async function setupSharing({invoke,listen,notify}) {
  let active=false, dirty=false, revision=0, controls=new Map(), timer;
  const port=el("webPort");
  port.value=localStorage.getItem("web-port") || "8080";
  await invoke("share",{key:"",port:8080});
  function publish() {
    if (!active || !dirty) return;
    dirty=false;
    const next=new Map(), parts={};
    for (const root of document.querySelectorAll("body>header,#board,body>footer,dialog[open],body>.choices:popover-open")) {
      const copy=root.cloneNode(true);
      const elements=[root,...root.querySelectorAll(interactive)];
      const clones=[copy,...copy.querySelectorAll(interactive)];
      elements.forEach((node,i)=>{
        const id=identify(node),clone=clones[i];
        next.set(id,node);
        clone.dataset.control=id;
        if (node.tagName==="INPUT") {
          clone.setAttribute("value",node.value);
          clone.toggleAttribute("checked",node.checked);
        }
        if (node.tagName==="SELECT") [...clone.options].forEach((o,j)=>o.toggleAttribute("selected",j===node.selectedIndex));
      });
      if (root.matches("dialog")) copy.removeAttribute("open");
      if (root.matches(".choices")) {
        copy.removeAttribute("popover");
        copy.dataset.scroll=root.querySelector(".choices-list")?.scrollTop || 0;
      }
      parts[root.id || root.tagName]=copy.outerHTML;
    }
    controls=next;
    invoke("publish",{frame:JSON.stringify({id:++revision,parts})}).catch(notify);
  }
  const invalidate=()=>{dirty=true;};
  const observer=new MutationObserver(records=>{
    if (records.some(r=>r.target.id!=="clock")) invalidate();
  });
  el("share").onclick=()=>el("sharing").showModal();
  el("link").onclick=()=>el("link").select();
  el("toggleShare").onclick=async()=>{
    if (!active && !port.reportValidity()) return;
    el("toggleShare").disabled=true;
    try {
      const key=active?"":Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,"0")).join("");
      const url=await invoke("share",{key,port:+port.value});
      active=!!key;
      port.disabled=active;
      el("link").value=active?url+"#"+key:"";
      el("toggleShare").textContent=active?"Arrêter le partage":"Démarrer le partage";
      el("share").textContent=active?"Partage actif":"Partager";
      if (active) {
        localStorage.setItem("web-port",port.value);
        observer.observe(document.body,{subtree:true,attributes:true,childList:true,characterData:true});
        document.addEventListener("input",invalidate,true);
        timer=setInterval(publish,120);
        dirty=true;
      } else {
        clearInterval(timer);
        controls.clear();
        observer.disconnect();
        document.removeEventListener("input",invalidate,true);
      }
    } catch(error) {el("link").value="Port "+port.value+" · "+error;}
    finally {el("toggleShare").disabled=false;}
  };
  await listen("remote-action",({payload:action})=>{
    if (!active) return;
    const {type,id,value,destination,offset}=action;
    const target=controls.get(id);
    const modal=document.querySelector("dialog[open]");
    dirty=true;
    if (!target?.isConnected || (modal && !modal.contains(target)) || target.disabled || !target.getClientRects().length) return;
    const menu=document.querySelector(".choices:popover-open");
    if (menu && !menu.contains(target)) menu.hidePopover();
    if (type==="click" && target.matches("button")) target.click();
    if (type==="context" && target.matches("button")) target.dispatchEvent(new MouseEvent("contextmenu",{cancelable:true}));
    if (type==="close") {
      if (target.matches("dialog")) target.close("cancel");
      if (target.matches(":popover-open")) target.hidePopover();
    }
    if (type==="change" && target.matches("input,select") && !target.readOnly && typeof value==="string") {
      if (target.type==="checkbox") target.checked=action.checked===true;
      else target.value=target.maxLength>0?value.slice(0,target.maxLength):value;
      target.dispatchEvent(new Event("input",{bubbles:true}));
      target.dispatchEvent(new Event("change",{bubbles:true}));
      if (target.matches(".coord")) target.dispatchEvent(new FocusEvent("blur"));
    }
    if (type==="resize" && target.matches(".divider") && Number.isFinite(value))
      target.dispatchEvent(new CustomEvent("board-resize",{detail:value}));
    if (type==="drop" && target.matches("#board .strip")) {
      const bay=controls.get(destination);
      if (!bay?.isConnected || !bay.matches("#trash,#board section")) return;
      const cards=bay.querySelectorAll(".strip");
      if (!Number.isInteger(offset) || offset<0 || offset>cards.length) return;
      const dataTransfer=new DataTransfer();
      const clientY=cards[offset]?.getBoundingClientRect().top ?? 1e6;
      target.dispatchEvent(new DragEvent("dragstart",{dataTransfer}));
      bay.dispatchEvent(new DragEvent("drop",{dataTransfer,clientY}));
      target.dispatchEvent(new DragEvent("dragend",{dataTransfer}));
    }
  });
}
