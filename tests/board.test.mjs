import test from "node:test";
import assert from "node:assert/strict";
import { arrange, fits } from "../ui/board.mjs";

test("Le filtre accepte un départ ou une arrivée et réserve les placements existants", () => {
  const strips = new Map(["A","B","C"].map((id,i) => [id, {callsign:id, departure:["LFPG","",""][i], arrival:["","LFPG",""][i]}]));
  const saved = {row:0,column:3,span:1};
  const layout = new Map([["B",saved]]);
  const {visible} = arrange(strips,layout,["lfpg"]);
  assert.deepEqual([...visible.keys()],["B","A"]);
  assert.equal(visible.get("A").row,1);
  assert.equal(visible.get("B"),saved);
  assert.equal(arrange(strips,layout,[]).visible.size,3);
});
test("La neuvième arrivée attend puis prend la place libérée", () => {
  const strips = new Map(Array.from({length:9},(_,i) => [i,{callsign:i}]));
  const layout = new Map();
  assert.equal(arrange(strips,layout,[]).overflow,1);
  layout.set(0,{row:2,column:0,span:2});
  const result = arrange(strips,layout,[]);
  assert.equal(result.overflow,0);
  assert.deepEqual(result.visible.get(8),{row:0,column:3,span:1});
  assert.equal(fits({row:2,column:1,span:1},[layout.get(0)]),false);
  assert.equal(fits({row:2,column:3,span:2},[]),false);
});
