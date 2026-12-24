// Shared by the desktop and remote boards. Keep slot origins on the same baseline.
window.alignBoardColumn=function(col) {
  if (!col.dataset.tracks) return;
  const slots=JSON.parse(col.dataset.tracks);
  if (!slots.some(v=>typeof v==="number" && v>0)) return;
  const rows=[...col.children], pitch=76, header=23;
  const flexible=slots.includes(0);
  const end=slots.findLastIndex(v=>v!=="RWY");
  const sizes=slots.map(n=>n==="RWY"?99:n?header+n*pitch:48);
  let excess=sizes.reduce((a,b)=>a+b,0)-col.clientHeight;
  for (let i=end;i>=0 && excess>0;i--) {
    if (!slots[i] || slots[i]==="RWY") continue;
    const cut=Math.min(sizes[i]-99,Math.ceil(excess/pitch)*pitch);
    sizes[i]-=cut;
    excess-=cut;
  }
  const tracks=col.dataset.baseTracks.split("|");
  col.style.gridTemplateRows=sizes.map((h,i)=>!slots[i]?tracks[i]:
    i===end && !flexible?"minmax(99px,1fr)":h+"px").join(" ");
  const origin=col.getBoundingClientRect().top-col.scrollTop;
  for (const row of rows) {
    const stack=row.querySelector(".gridded");
    if (!stack) continue;
    const top=Math.round(row.getBoundingClientRect().top-origin);
    const space=row.clientHeight-row.querySelector("h2").offsetHeight;
    const offset=(pitch-top%pitch)%pitch;
    const inset=space>=pitch+offset?offset:0;
    const remainder=(space-inset)%pitch;
    stack.style.marginTop=inset+"px";
    stack.style.marginBottom=Math.max(0,remainder)+"px";
  }
};
window.addEventListener("resize",()=>document.querySelectorAll("#board .column").forEach(window.alignBoardColumn));
