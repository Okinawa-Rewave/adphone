import { describe, expect, it } from "vitest";
import { cellFor, type Zone } from "./contact";
import { drill, START } from "./drill";
import { distance, onPath, project, shift, type Fix, type Point } from "./geo";
import { Streets, walkable, type Road } from "./roads";
import { CATALOG, instructions, plan, sections, signalOnRoute, type Block, type Site } from "./route";

const now = 1797902400000;
const fix: Fix = { ...START, at:now, source:"gps", accuracy:7 };
const point = (x:number,y=0) => shift(fix,x,y);
const site = (p: Point, hazards=[4]): Site => ({...p,name:"test",hazards,address:"test",note:""});
const road = (points: Point[], highway="residential", props:Record<string,string> = {}): Road =>
  ({properties:{highway,...props},geometry:{type:"LineString",coordinates:points.map(p=>[p.lng,p.lat])}});
const block = (x:number, y=0): Block => ({ ...point(x,y), radius:20, label:"閉鎖" });
function route(roads: Road[], blocks: Block[]=[], avoid=false, dest=site(point(400))) {
  return plan(fix,4,blocks,now,avoid,[dest],new Streets(roads));
}
const direct = road([fix,point(400)]);
const detour = road([fix,point(0,140),point(400,140),point(400)]);
describe("pedestrian graph", () => {
  it("keeps the first street bearing when a turn is closer than the usual lookahead", () => {
    const path = [fix, fix, point(7,7), point(14,14), point(-20,48)];
    const legs = sections(path);
    expect(legs.map(x => x.heading)).toEqual(["北東", "北西"]);
    expect(legs[1].offset).toBeCloseTo(19.8,1);
    expect(sections([fix,fix])).toEqual([]);
  });
  it("omits restricted roads and requires explicit foot access for trunk roads", () => {
    for (const highway of ["motorway","motorway_link","construction","proposed","trunk","steps_link"])
      expect(walkable({highway})).toBe(false);
    for (const extra of [{foot:"no"},{access:"private"},{sidewalk:"separate"},{motorroad:"yes"},{service:"driveway"}])
      expect(walkable({highway:"primary",...extra})).toBe(false);
    expect(walkable({highway:"trunk",foot:"yes"})).toBe(true);
  });
  it("does not connect two roads that only cross in the drawing", () => {
    const crossing = [road([fix,point(320)]), road([point(200,-90),point(200,110)])];
    expect(route(crossing,[],false,site(point(200,110))).routes).toHaveLength(0);
  });
  it("does not draw a shortcut between disconnected components or over a missing approach", () => {
    expect(route([road([fix,point(150)]),road([point(300),point(400)])]).routes).toHaveLength(0);
    expect(route([direct],[],false,site(point(400,90))).routes).toHaveLength(0);
    expect(route([road([point(45),point(400)])]).routes).toHaveLength(0);
  });
  it("checks the interior of a long edge for hazards, not just its vertices", () => {
    expect(route([direct],[block(200)]).routes).toHaveLength(0);
    const r = route([direct,detour],[block(200)]).routes[0];
    expect(r.length).toBeCloseTo(680,0);
    for (let i=1;i<r.path.length;i++) expect(project(point(200),r.path[i-1],r.path[i]).gap).toBeGreaterThan(20);
  });
  it("does not pass through a hazard between the road end and building centre", () => {
    expect(route([direct],[block(400,30)],false,site(point(400,55))).routes).toHaveLength(0);
    expect(route([direct],[block(26)]).why).toContain("出発点の付近");
  });
  it("filters stairs and exports a road-only portion, with endpoint uncertainty separately", () => {
    const stairs = road([fix,point(400)],"steps");
    expect(route([stairs,detour]).routes[0].steps).toBe(true);
    expect(route([stairs,detour],[],true).routes[0].length).toBeCloseTo(680,0);
    const r=route([direct],[],false,site(point(400,40))).routes[0];
    expect(r.length).toBeCloseTo(400,1);
    expect(r.endGap).toBeCloseTo(40,1);
    expect(distance(r.path[r.path.length-1],r.site)).toBeCloseTo(40,1);
  });
  it("rejects stale or inaccurate GPS, missing or different disaster designation", () => {
    const data=[site(point(400))], map=new Streets([direct]);
    for (const f of [null,{...fix,at:now-45001},{...fix,accuracy:51},{...fix,lat:NaN}])
      expect(plan(f,4,[],now,false,data,map).routes.length).toBe(0);
    for (const hazard of [0, 1, 5, 6, 8, 42])
      expect(plan(fix,hazard,[],now,false,data,map).routes.length).toBe(0);
    expect(plan({...fix,source:"manual"},4,[],now+3_600_000,false,data,map).routes).toHaveLength(1);
  });
  it("reports radio evidence only when the computed route actually enters that cell", () => {
    const result = route([direct,detour]).routes[0];
    const z: Zone = {...cellFor(point(200)),kind:"ack",source:"shared",at:now};
    const hit = signalOnRoute(result,[z],now);
    expect(hit?.distance).toBeCloseTo(50,0);
    expect(signalOnRoute(result,[{...z,kind:"heard"}],now)).toBeNull();
    expect(signalOnRoute(result,[{...z,kind:"present"}],now)).toBeNull();
    expect(signalOnRoute(result,[{...z,...cellFor(point(200,400))}],now)).toBeNull();
    expect(signalOnRoute(result,[z],now+600_000)).toBeNull();
    expect(result.length).toBeCloseTo(400,0);
  });
});

describe("bundled Nago data", () => {
  it("keeps per-disaster membership and separate city coverage", () => {
    expect(CATALOG).toHaveLength(99);
    expect([1,2,3,4,5].map(k=>CATALOG.filter(x=>x.hazards.includes(k)).length)).toEqual([95,90,95,90,99]);
    const held = ["名護第一学校給食センター職員駐車場","許田区津波避難目標地点","羽地大橋","勝山病院駐車場"];
    expect(CATALOG.filter(s=>held.includes(s.name))).toHaveLength(0);
    expect(plan({...fix,lat:35.658,lng:139.701},4,[],now).routes).toEqual([]);
  });
  it("moves along saved roads and has a different route when a road closes", () => {
    const scene=drill(fix,now);
    const initial=plan(fix,4,[],now).routes[0];
    expect(scene.condition).toBe("gap");
    expect(initial.length).toBeGreaterThan(365);
    expect(initial.length).toBeLessThan(375);
    expect(instructions(initial)).toContain("北東方向に約20 m");
    const signal=signalOnRoute(initial,scene.zones,now);
    expect(signal?.distance).toBeGreaterThan(270);
    expect(signal?.distance).toBeLessThan(290);
    const p=onPath(initial.path,300);
    expect(drill(p,now).condition).toBe("heard");
    expect(drill(p,now,true).condition).toBe("ack");
    const closed = {...onPath(initial.path,135), label:"test", radius:35};
    const alternate = plan(fix,4,[closed],now).routes[0];
    expect(alternate.site).not.toBe(initial.site);
    expect(alternate.length).toBeGreaterThan(585);
    expect(alternate.length).toBeLessThan(600);
  });
});
