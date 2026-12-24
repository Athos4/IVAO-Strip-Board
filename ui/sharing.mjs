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
  let active=false, dirty=true, revision=Date.now(), controls=new Map();
  const storageKey="strip-sharing-key";
  let key=localStorage.getItem(storageKey);
  if (!/^[0-9]{6}$/.test(key || "")) {
    const random=new Uint32Array(1);
    do { crypto.getRandomValues(random); } while (random[0]>=4294000000);
    key=String(random[0]%1000000).padStart(6,"0");
    localStorage.setItem(storageKey,key);
  }
  el("shareCode").textContent=key;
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
        if (node.dataset.flashUntil) {
          const left=Number(node.dataset.flashUntil)-Date.now();
          if (left<=0) clone.classList.remove("activating");
          else clone.style.animationDelay=(left-5000)+"ms";
        }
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
  async function ensureSharing() {
    try {
      const url=await invoke("share",{key});
      const link=url+"#"+key;
      if (!active || el("link").value!==link) {
        el("link").value=link;
        el("share").textContent="Partage actif";
      }
      active=true;
      dirty=true;
      publish();
    } catch(error) {
      active=false;
      el("share").textContent="Partage indisponible";
      el("link").value="Port 8080 · "+error+" · Nouvelle tentative dans 5 s";
    } finally {
      setTimeout(ensureSharing,5000);
    }
  }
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
      if (!bay?.isConnected || !bay.matches("footer,#board section")) return;
      const cards=bay.querySelectorAll(".strip");
      const manual=bay.querySelector(".stack.off");
      if (!Number.isInteger(offset) || offset<0 || offset>(manual?10000:cards.length)) return;
      const dataTransfer=new DataTransfer();
      const clientY=manual ? manual.getBoundingClientRect().top-manual.scrollTop+76*offset+38 : cards[offset]?.getBoundingClientRect().top ?? 1e6;
      target.dispatchEvent(new DragEvent("dragstart",{dataTransfer}));
      bay.dispatchEvent(new DragEvent("drop",{dataTransfer,clientY}));
      target.dispatchEvent(new DragEvent("dragend",{dataTransfer}));
    }
  });
  observer.observe(document.body,{subtree:true,attributes:true,childList:true,characterData:true});
  document.addEventListener("input",invalidate,true);
  setInterval(publish,120);
  await ensureSharing();
}
