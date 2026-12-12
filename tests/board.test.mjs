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
  assert.equal(bays.get(outbound)[0].callsign,"A");
  assert.equal(bays.get(inbound).length,0);
  assert.equal(distribute(defaults.LOC,list,{},now+60000).get(inbound)[0].callsign,"B");
});
test("APP inclut les survols et conserve le déplacement manuel",() => {
  const list = flights(payload,{id:"PARIS"},["LFPG"]);
  assert.equal(list[2].label,"ENTRY");
  const moves = {[list[2].key]:{bay:"FINAL",order:1}};
  assert.equal(distribute(defaults.APP,list,moves,now).get("FINAL")[0].callsign,"C");
  assert.equal(distribute(defaults.APP,list,{},now).get(inbound)[0].callsign,"C");
});
test("Colonnes libres et BAY obligatoires uniques",() => {
  assert.equal(parseColumns(inbound+" | TAXI\n"+outbound).length,2);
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
  const {layout,filters} = parseLayout("[OKIPA, BANOX] FINAL\n"+inbound+" | "+outbound,true);
  const a = {key:"a",bay:inbound,time:now,route:"DCT BANOX/N0400F230"};
  const b = {...a,key:"b",route:"BANOX1A"};
  const details = profile({flight:{},sampledAt:new Date(now).toISOString(),points:[{name:"OKIPA",minuteOffset:25}]});
  assert.equal(new Date(details.points[0].time).toISOString(),"2026-12-13T00:05:00.000Z");
  const c = {...b,...details,key:"c"};
  const result = distribute(layout,[a,b,c],{},now,filters);
  assert.deepEqual(result.get("FINAL").map(s=>s.key),["a","c"]);
  assert.deepEqual(result.get(inbound),[b]);
  assert.deepEqual(distribute(layout,[a],{a:{bay:outbound}},now,filters).get(outbound),[a]);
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
test("Trois colonnes maximum, migration des BAY et des filtres APP",()=>{
  assert.throws(()=>parseColumns([inbound,"A","B",outbound].join("\n")),/Trois/);
  const old = {APP:[[inbound],["A"],["B"],[outbound]],filters:[[],[],["ABC"],["XYZ"]]};
  assert.ok(migrateColumns(old));
  assert.deepEqual(old.APP,[[inbound],["A"],["B",outbound]]);
  assert.deepEqual(old.filters,[[],[],["ABC","XYZ"]]);
  assert.ok(!migrateColumns(old));
  for (const cols of Object.values(defaults)) assert.equal(cols.length,3);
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
  assert.deepEqual(routePoints(s,"D").map(p=>p.name),["DDD","CCC","BBB","AAA"]);
  assert.deepEqual(routePoints(s,"A").map(p=>p.name),["FFF","EEE","DDD","CCC"]);
});
