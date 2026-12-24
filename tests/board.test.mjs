import test from "node:test";
import assert from "node:assert/strict";
import {migrateBoards, validateLayout, airportTargets, flights, distribute, inbound, outbound} from "../ui/board.mjs";

const defaults={LOC:[[{name:"EVL",type:"EVL"}]],APP:[[{name:"EVL",type:"EVL"},{name:"FINAL",type:"Libre"}]]};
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
test("Tableau vierge et BAY personnalisées",()=>{
  assert.deepEqual(migrateBoards({})[0].layout,[]);
  assert.throws(()=>validateLayout([[{name:"A"},{name:"a"}]]));
  const layout=validateLayout([[{type:"EVL",name:"Nord",filter:"LFPGARR, MOPAR LORNI"},
    {type:"EVL",name:"Sorties",filter:"LFPGDEP"},{type:"RWY",name:"26L"}]]);
  const flights=["MOPAR","LORNI","MOPAR1A","DCT","MOPAR"].map((route,i)=>({
    key:i,arrival:i===4?"LFBO":"LFPG",departure:i===3?"LFPG":"EGLL",route,time:now
  }));
  const result=distribute(layout,flights,{},now);
  assert.deepEqual(result.get("Nord").map(f=>f.key),[0,1]);
  assert.deepEqual(result.get("Sorties").map(f=>f.key),[3]);
  assert.deepEqual(result.get("26L"),[]);
});

import {approach,profile,kind,hours} from "../ui/board.mjs";
test("APP exclut les volumes aérodrome, tour et en route",()=>{
  const terminal = {terminalVolume:true,sectorCount:1,positionId:"LFBOGL"};
  assert.ok(approach(terminal));
  assert.ok(!approach({...terminal,sectorCount:0}));
  assert.ok(!approach({...terminal,sectorIds:["LFBO_TWR"]}));
  assert.ok(!approach({...terminal,terminalVolume:false}));
});
test("Filtres de route, correspondance exacte, profil et priorité manuelle",()=>{
  const layout=[[{type:"Libre",name:"FINAL",filter:"OKIPA, BANOX"}],[{type:"EVL",name:"EVL"}]];
  const a = {key:"a",bay:inbound,time:now,route:"DCT BANOX/N0400F230"};
  const b = {...a,key:"b",route:"BANOX1A"};
  const details = profile({flight:{},sampledAt:new Date(now).toISOString(),points:[{name:"OKIPA",minuteOffset:25}]});
  assert.equal(new Date(details.points[0].time).toISOString(),"2026-12-13T00:05:00.000Z");
  const c = {...b,...details,key:"c"};
  const result = distribute(layout,[a,b,c],{},now);
  assert.deepEqual(result.get("FINAL").map(s=>s.key),["a","c"]);
  assert.deepEqual(result.get("EVL"),[b]);
  assert.deepEqual(distribute(layout,[a],{a:{bay:outbound}},now).get("EVL"),[a]);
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
  const layout=["EVL","A","B","RUNWAY"].map(name=>[{name}]);
  assert.equal(validateLayout(layout).length,4);
  assert.throws(()=>validateLayout([...layout,[{name:"C"}]]),/Quatre/);
  assert.throws(()=>validateLayout([Array(6).fill({name:"A"})]),/cinq/);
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
test("Points du profil avec procédures, ordre de lecture de droite à gauche",()=>{
  const s = {departure:"LFPG",arrival:"EGLL",route:"LFPG PG1A AAA BBB/N0400F320 CCC DDD EEE FFF EGLL",
    points:"LFPG PG092 PG1A AAA BBB CCC DDD EEE FFF LL123 EGLL".split(" ").map((name,time)=>({name,time}))};
  assert.deepEqual(routePoints(s,"D").map(p=>p.name),["BBB","AAA","PG1A","PG092","LFPG"]);
  assert.deepEqual(routePoints(s,"A").map(p=>p.name),["EGLL","LL123","FFF","EEE","DDD"]);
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

import {departureSids} from "../ui/clearances.mjs";
import {planKey} from "../ui/board.mjs";
test("SID par piste et premier point en route",()=>{
  const flight={departure:"LFPG",route:"N0440F350 DCT AGOPA/N0420F320 DCT ERIXU"};
  assert.deepEqual(departureSids(flight,"26R"),["AGOP7B","AGOP7E"]);
  assert.deepEqual(departureSids(flight,"27L"),["AGOP7A","AGOP7D","AGOP7Z"]);
  assert.deepEqual(departureSids(flight,""),[]);
  assert.deepEqual(departureSids({...flight,route:"DCT XXXXX DCT AGOPA"},"26R"),[]);
  assert.ok(departureSids({departure:"LFBO",route:"AMOLO"},"14L").includes("AMOL7A"));
});
test("FPL enrichi, révisé et remplacé dans la fenêtre H−30",()=>{
  const history={},flight={key:"initial",callsign:"TST",departure:"LFPG",arrival:"EGLL",time:now+31*60000};
  const plan={fplId:12345678,fplRevision:1,route:"AGOPA"};
  assert.equal(planKey(history,flight),"initial");
  assert.equal(planKey(history,flight,plan),"initial");
  assert.equal(planKey(history,flight,{...plan,heading:360}),"initial");
  const revised=planKey(history,flight,{...plan,fplRevision:2});
  assert.notEqual(revised,"initial");
  assert.equal(planKey(history,flight,{...plan,fplRevision:2}),revised);
  const replaced=planKey(history,flight,{...plan,fplId:22345678});
  assert.notEqual(replaced,revised);
  assert.notEqual(planKey(history,flight,{...plan,fplId:22345678,route:"ERIXU"}),replaced);
  const list=[{...flight,key:replaced}], moves={initial:{bay:"EVL"}};
  assert.equal(distribute(defaults.LOC,list,moves,now).get("EVL").length,0);
  assert.equal(distribute(defaults.LOC,list,moves,now+60000).get("EVL").length,1);
});

import {completedAtStartup} from "../ui/board.mjs";
test("Sortie de volume et mouvements déjà terminés au démarrage",()=>{
  assert.equal(completedAtStartup({label:"ENTRY",exitTime:now},now),true);
  assert.equal(completedAtStartup({label:"ENTRY",exitTime:now+60000},now),false);
  assert.equal(completedAtStartup({label:"ENTRY",exitTime:null,ground:false},now),false);
  assert.equal(completedAtStartup({label:"ETA",ground:true,phase:"Boarding"},now),false);
  assert.equal(completedAtStartup({label:"ETA",ground:true,phase:"On Blocks"},now),true);
  assert.equal(completedAtStartup({label:"ETA",phase:"Landed"},now),true);
  assert.equal(completedAtStartup({label:"ETD",ground:false},now),true);
  assert.equal(completedAtStartup({label:"ETD",ground:true,phase:"Departing",actualDepartureTime:null},now),false);
  assert.equal(completedAtStartup({label:"ETD",ground:true,actualDepartureTime:34560},now),true);
});

import {stripLifecycle} from "../ui/board.mjs";

test("Arrival revises estimates only at H-5 and flashes once for five seconds",()=>{
  const flight={time:1800000,label:"ETA",arrival:"LFPG",points:[{name:"MOPAR",time:1000}]};
  const first=stripLifecycle(flight,"A",null,0);
  flight.points[0].time=2000;
  const before=stripLifecycle(flight,"A",first,1499999);
  assert.equal(before.stripState,"EVL");
  assert.equal(before.estimates["fix:MOPAR:0"],1000);
  const act=stripLifecycle(flight,"A",before,1500000);
  assert.equal(act.stripState,"ACT");
  assert.equal(act.flashUntil,1505000);
  flight.points[0].time=3000;
  flight.time+=600000;
  assert.deepEqual(stripLifecycle(flight,"A",act,1504999),act);
  assert.equal(stripLifecycle(flight,"A",act,1505000).flashUntil,0);
  assert.equal(act.estimates["fix:MOPAR:0"],2000);
});

test("Departure activates on movement and remains active after stopping",()=>{
  const flight={ground:true,groundSpeed:0,time:0};
  const waiting=stripLifecycle(flight,"D",null,1000);
  assert.equal(waiting.stripState,"EVL");
  const moving=stripLifecycle({...flight,groundSpeed:1},"D",waiting,2000);
  assert.equal(moving.flashUntil,7000);
  assert.equal(stripLifecycle(flight,"D",moving,3000).stripState,"ACT");
});

import {encodeAltitude,decodeAltitude,syncClearances} from "../ui/clearances.mjs";
test("Aurora clearance round trips across transition altitude",()=>{
  for (const [label,wire] of [["3000","030"],["5000","050"],["FL070","070"],["FL330","330"],["",""]]) {
    assert.equal(encodeAltitude(label),wire);
    assert.equal(decodeAltitude(wire,5000),label);
  }
  assert.equal(decodeAltitude("070",7000),"7000");
  assert.throws(()=>encodeAltitude("3050"));
});
test("Aurora assignments are idempotent and only explicit blanks clear them",()=>{
  const notes={};
  const live={altitude:1700,clearances:{heading:"270",level:"030",speed:"210",stand:"G2"}};
  assert.ok(syncClearances(notes,live,5000));
  assert.deepEqual(notes,{heading:"270°",level:"3000",speed:"210",stand:"G2",reached:false});
  assert.equal(syncClearances(notes,live,5000),false);
  assert.equal(syncClearances(notes,{clearances:{level:null}},5000),false);
  assert.ok(syncClearances(notes,{clearances:{level:""}},5000));
  assert.equal(notes.level,"");
  assert.equal(notes.history.level.length,1);
});

test("Ground profile uses EOBT plus iATFM mean taxi and preserves point intervals across midnight",()=>{
  const data={sampledAt:"2026-12-24T00:01:00Z",flight:{departure:"LFPG",onGround:true,eobt:"23:50"},
    points:[{name:"LFPG",minuteOffset:3},{name:"AGOPA",minuteOffset:11}]};
  const result=profile(data);
  assert.equal(result.takeoff,Date.parse("2026-12-24T00:07:00Z"));
  assert.equal(result.points[1].time,Date.parse("2026-12-24T00:15:00Z"));
  data.flight.onGround=false;
  assert.equal(profile(data).points[1].time,Date.parse("2026-12-24T00:12:00Z"));
  data.flight.onGround=true;
  data.points.shift();
  const departure=profile(data);
  assert.equal(routePoints({...departure,departure:"LFPG"},"D").at(-1).time,result.takeoff);
  assert.equal(departure.points[0].time,result.takeoff+11*60000);
});

import {formatFrequency} from "../ui/clearances.mjs";
test("Transfer frequencies in kHz and MHz",()=>{
  for (const value of ["118655",118655,"118655.000","118.655"]) assert.equal(formatFrequency(value),"118.655");
  assert.equal(formatFrequency(123.45),"123.450");
});

test("LFRS departure cannot freeze 1216 when EOBT is 1220",()=>{
  const base=Date.parse("2026-12-24T12:16:00Z");
  const s={departure:"LFRS",arrival:"LFKJ",eobt:"12:20",ground:false,sampled:base,
    points:[{name:"LFRS",time:base},{name:"LULID",time:base+60000}]};
  const old={stripState:"ACT",estimates:{"airport:D:LFRS":base,"fix:LULID:0":base+60000}};
  const result=stripLifecycle(s,"D",old,base);
  assert.equal(result.estimates["airport:D:LFRS"],base+15*60000);
  assert.equal(result.estimates["fix:LULID:0"],base+16*60000);
});
test("Short arrival completes both endpoints and assigned terminal legs",()=>{
  const s={departure:"LFRN",arrival:"LFRS",points:[{name:"GODAN"}]};
  assert.deepEqual(routePoints(s,"A").map(p=>p.name),["LFRS","NITEM","GODAN","LFRN"]);
  assert.deepEqual(routePoints({...s,sid:"GODA5W"},"A").map(p=>p.name),["LFRS","NITEM","GODAN","RN602","RN601"]);
});
