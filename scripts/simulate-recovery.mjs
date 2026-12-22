// Deterministic coverage check for the saved street data. Each grid square
// contributes one sample regardless of the number of road segments in it.
import { strict as assert } from "node:assert";
import { createRequire } from "node:module";
import { build } from "esbuild";

await build({
  stdin: {
    contents: 'export * from "./recovery/geo"; export * from "./recovery/roads"; export * from "./recovery/route";',
    resolveDir: process.cwd(),
  },
  outfile:"dist/recovery-model.cjs", bundle:true, platform:"node",
});
const { HAZARD, CATALOG, METRES, between, distance, scaleX, streets, plan, onPath, project } =
  createRequire(import.meta.url)("../dist/recovery-model.cjs");
const center = {lat:26.60,lng:128.02}, side = 500;
const cells = new Map();
const now = 1797902400000;
for (const edge of streets().near(center,15000)) {
  if (!edge.walk) continue;
  const pos = between(edge.a,edge.b,0.5);
  const east = (pos.lng-center.lng)*scaleX(center)/side;
  const north = (pos.lat-center.lat)*METRES/side;
  const x = Math.round(east), y = Math.round(north);
  const key = x + "/" + y;
  const offset = Math.hypot(east-x,north-y);
  if (cells.has(key) && offset >= cells.get(key).offset) continue;
  cells.set(key,{ pos,offset });
}
const starts = [...cells.values()].map(s => s.pos)
  .filter(p => CATALOG.some(site => distance(p,site)<=2500))
  .map(p => ({...p,source:"gps",at:now,accuracy:7}));
assert(starts.length > 0);
console.log("500 m cells in the sample area with a walkable road:",cells.size);
console.log("Starts within 2.5 km of any stored site:",starts.length);
const table = [];
for (const hazard of [1,2,3,4,5]) {
  const row = {hazard:HAZARD[hazard],near:0,route:0,walking:0,kept:0,closures:0,same:0,changed:0,stop:0};
  for (const start of starts) {
    const { routes,candidates } = plan(start,hazard,[],now);
    if (candidates.length) row.near++;
    if (!routes.length) continue;
    row.route++;
    const first = routes[0];
    assert(first.site.hazards.includes(hazard));
    assert(first.length+first.startGap+first.endGap <= 2500);
    if (first.length >= 120) {
      row.walking++;
      const moved = {...start,...onPath(first.path,100),at:now+90000};
      const after = plan(moved,hazard,[],moved.at).routes.find(r=>r.site===first.site);
      if (after) {
        row.kept++;
        assert(after.site.hazards.includes(hazard));
      }
      assert.equal(plan(start,hazard,[],moved.at).routes.length,0);
    }
    if (first.length < 90) continue;
    row.closures++;
    const block = {...onPath(first.path,Math.min(first.length/2,135)),radius:40,label:"test"};
    const alternate = plan(start,hazard,[block],now).routes;
    for (const option of alternate) {
      assert(option.site.hazards.includes(hazard));
      const points = [start,...option.path,option.site];
      for (let i=1; i<points.length; i++) {
        assert(project(block,points[i-1],points[i]).gap>block.radius);
      }
    }
    if (!alternate.length) row.stop++;
    else if (alternate[0].site === first.site) row.same++;
    else row.changed++;
  }
  assert.equal(row.closures,row.same+row.changed+row.stop);
  table.push(row);
}
console.table(table);
console.log("Sampled road geometry only. No prediction of real access, safety, or signal coverage.");
