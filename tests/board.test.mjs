import test from "node:test";
import assert from "node:assert/strict";
import {defaults, parseColumns, airportTargets, flights, distribute, inbound, outbound} from "../ui/board.mjs";

const now = Date.parse("2026-12-12T23:40:00Z");
const payload = {sampledAt:"2026-12-12T23:40:49Z",rows:[{volumeAircraftLogs:[
  {callsign:"A",departureId:"LFPG",arrivalId:"EGLL",entryMinuteOffset:30},
  {callsign:"B",departureId:"EDDF",arrivalId:"LFPG",entryMinuteOffset:31},
  {callsign:"C",departureId:"EDDF",arrivalId:"EGLL",entryMinuteOffset:10}
]}]};
test("LOC utilise les deux sens du volume aérodrome et respecte H-30 à minuit",async () => {
  const {targets,missing} = await airportTargets([{positionId:"LFPG",airportIds:["LFPG"]}],["LFPG"],
    async () => ({departure:["LFPG"],arrival:["LFPG"]}));
  assert.deepEqual(missing,[]);
  const list = targets.flatMap(t => flights(payload,t,[]));
  assert.deepEqual(list.map(s => s.label),["ETD","ETA"]);
  const bays = distribute(defaults.LOC,list,{},now);
  assert.deepEqual(bays.get("EVL").map(s=>s.callsign),["A"]);
  assert.deepEqual(distribute(defaults.LOC,list,{},now+60000).get("EVL").map(s=>s.callsign),["A","B"]);
});
test("APP inclut les survols et conserve le déplacement manuel",() => {
  const list = flights(payload,{id:"PARIS"},["LFPG"]);
  assert.equal(list[2].label,"ENTRY");
  const moves = {[list[2].key]:{bay:"FINAL",order:1}};
  assert.equal(distribute(defaults.APP,list,moves,now).get("FINAL")[0].callsign,"C");
  assert.equal(distribute(defaults.APP,list,{},now).get("EVL")[0].callsign,"C");
});
test("Colonnes libres et BAY obligatoires uniques",() => {
  assert.equal(parseColumns("EVL\nTAXI").length,2);
  assert.throws(()=>parseColumns(inbound));
  assert.throws(()=>parseColumns(inbound+"|"+outbound+"|"+inbound));
});

import {approach,parseLayout,profile,kind,hours} from "../ui/board.mjs";
test("APP exclut les volumes aérodrome, tour et en route",()=>{
  const terminal = {terminalVolume:true,sectorCount:1,positionId:"LFBOGL"};
  assert.ok(approach(terminal));
  assert.ok(!approach({...terminal,sectorCount:0}));
  assert.ok(!approach({...terminal,sectorIds:["LFBO_TWR"]}));
  assert.ok(!approach({...terminal,terminalVolume:false}));
});
test("Filtres de route, correspondance exacte, profil et priorité manuelle",()=>{
  const {layout,filters} = parseLayout("[OKIPA, BANOX] FINAL\nEVL",true);
  const a = {key:"a",bay:inbound,time:now,route:"DCT BANOX/N0400F230"};
  const b = {...a,key:"b",route:"BANOX1A"};
  const details = profile({flight:{},sampledAt:new Date(now).toISOString(),points:[{name:"OKIPA",minuteOffset:25}]});
  assert.equal(new Date(details.points[0].time).toISOString(),"2026-12-13T00:05:00.000Z");
  const c = {...b,...details,key:"c"};
  const result = distribute(layout,[a,b,c],{},now,filters);
  assert.deepEqual(result.get("FINAL").map(s=>s.key),["a","c"]);
  assert.deepEqual(result.get("EVL"),[b]);
  assert.deepEqual(distribute(layout,[a],{a:{bay:outbound}},now,filters).get("EVL"),[a]);
});
test("Heures de départ, d’arrivée et de circuit",()=>{
  assert.equal(hours("D","I")[0],"Roulage");
  assert.equal(hours("D","V")[1],"1er contact");
  assert.equal(hours("A","I")[0],"4 NM");
  assert.equal(hours("A","V")[0],"");
  assert.equal(kind({departure:"LFBO",arrival:"LFBO"},["LFBO"]),"L");
  assert.equal(hours("L","I")[3],"Atterrissage");
});

import {migrateColumns} from "../ui/board.mjs";
import {highestFiled} from "../ui/board.mjs";
test("EVL commune, quatre colonnes et cinq BAY",()=>{
  const text=["EVL","A","B","RUNWAY"].join("\n");
  assert.equal(parseColumns(text).length,4);
  assert.throws(()=>parseColumns(text+"\nC"),/Quatre/);
  assert.throws(()=>parseColumns(text+"|C|D|E|F|G"),/Cinq/);
  assert.throws(()=>parseColumns(inbound+"\n"+outbound),/EVL/);
  const old={APP:[[inbound],["A"],["B"],[outbound]],filters:[[],[],["ABC"],["XYZ"]]};
  assert.ok(migrateColumns(old));
  assert.deepEqual(old.APP,[["EVL"],["A"],["B"]]);
  assert.ok(!migrateColumns(old));
});
test("Niveau déposé et changements de niveau",()=>{
  assert.equal(highestFiled("FL330","OKIPA/N0420F370 DCT ABC/M080F350"),"FL370");
  assert.equal(highestFiled(90,"N0380F080"),"FL090");
  assert.equal(highestFiled("VFR","DCT"),"");
});


import {departureClock,routePoints,wakeCode} from "../ui/board.mjs";
test("Heure déposée et turbulence IVAO",()=>{
  assert.equal(departureClock({departureTime:0}),"0000");
  assert.equal(departureClock({departureTime:41100,eobt:"11:45"}),"1125");
  assert.equal(departureClock({filed:"09:34"}),"0934");
  assert.equal(wakeCode("MEDIUM"),"M");
  assert.equal(wakeCode("J"),"J");
  assert.equal(wakeCode(null),"");
});
test("Quatre points hors procédures, ordre de lecture de droite à gauche",()=>{
  const s = {departure:"LFPG",arrival:"EGLL",route:"LFPG PG1A AAA BBB/N0400F320 CCC DDD EEE FFF EGLL",
    points:"LFPG PG092 PG1A AAA BBB CCC DDD EEE FFF LL123 EGLL".split(" ").map((name,time)=>({name,time}))};
  assert.deepEqual(routePoints(s,"D").map(p=>p.name),["DDD","CCC","BBB","AAA","LFPG"]);
  assert.deepEqual(routePoints(s,"A").map(p=>p.name),["EGLL","FFF","EEE","DDD","CCC"]);
});

import {stationFor,levels,assignClearance,nearest,headings,speeds,runwayCount,runwayEnds} from "../ui/clearances.mjs";
test("ATIS du terrain et couche de transition",()=>{
  const station=stationFor("LFPN",[{id:"LFPN_TWR",lines:["TL FL075 TA 5000ft"]}]);
  const options=levels(station);
  assert.deepEqual(options.filter(x=>x.disabled).map(x=>x.label),["FL070","FL060"]);
  for (const label of ["5000","FL075","FL080"]) assert.ok(options.some(x=>x.label===label && !x.disabled));
  assert.deepEqual(levels(stationFor("LFBO",[])),[]);
});
test("Ancienne clairance atteinte ou interrompue",()=>{
  const note={};
  assignClearance(note,"level","4000",2500);
  assignClearance(note,"level","FL070",3250);
  assert.deepEqual(note.history.level.at(-1),{label:"4000",reached:false});
  assignClearance(note,"level","FL090",6975);
  assert.deepEqual(note.history.level.at(-1),{label:"FL070",reached:true});
});
test("Historique complet, y compris les anciennes annotations",()=>{
  const note={level:"4000",previous:{label:"3000",reached:true}};
  for (const key of ["heading","speed","level"]) {
    for (const value of ["A","B","C","D"]) assignClearance(note,key,value);
    assert.deepEqual(note.history[key].slice(-3).map(x=>x.label),["A","B","C"]);
  }
  assert.equal(note.history.level[0].reached,true);
});
test("Caps, vitesses et pistes physiques",()=>{
  assert.equal(nearest(1),"360°");
  assert.equal(nearest(228),"230°");
  assert.equal(headings.length,72);
  assert.equal(speeds.length,15);
  assert.equal(runwayCount("LFPG"),4);
  assert.deepEqual(runwayEnds("LFBO"),["14L","14R","32L","32R"]);
});

import {approachVolumes} from "../ui/board.mjs";
test("Rennes exclut les autres terrains, les volumes en route et les volumes sans ES",async()=>{
  const rows=["LFRN","LFRNCN","LFRNARR","LFRNGRP","LFBOGL"].map(positionId=>({
    positionId,terminalVolume:positionId!=="LFRN",sectorCount:positionId==="LFRNARR"?0:1
  }));
  const result=await approachVolumes(rows,"LFRN",async id=>({sectors:id==="LFRNGRP"?["GROUP"]:["LFRNDD (ES)"]}));
  assert.deepEqual(result.map(r=>r.positionId),["LFRNCN"]);
});

test("Aéroport sans profil ETFMS, horaire et survol",()=>{
  const flight={departure:"LFPG",arrival:"EGLL",label:"ETA",time:now};
  assert.equal(routePoints(flight,"A")[0].time,now);
  assert.equal(routePoints(flight,"D")[0].name,"LFPG");
  assert.equal(routePoints(flight,"D")[0].time,undefined);
  assert.deepEqual(routePoints(flight,"T"),[]);
});
