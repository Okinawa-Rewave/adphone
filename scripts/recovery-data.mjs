// Refresh static sources at build time only. See docs/recovery.md for credits and scope.
// node scripts/recovery-data.mjs [local tile directory] [YYYY-MM-DD]
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";

const [cache, accessed = new Date().toISOString().slice(0, 10)] = process.argv.slice(2).filter(arg => arg !== "--review");
const output = new URL("../assets/recovery/", import.meta.url);
const tiles = "https://cyberjapandata.gsi.go.jp/xyz/";
const boxes = [
  [127.89, 26.50, 128.15, 26.70],
  [139.645, 35.617, 139.74, 35.714],
];
const within = ([x, y]) => boxes.some(([w, s, e, n]) => w <= x && x <= e && s <= y && y <= n);

async function bytes(path, file) {
  if (cache) return readFile(cache + "/" + file);
  const res = await fetch(tiles + path, { signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw Error(path + " " + res.status);
  return Buffer.from(await res.arrayBuffer());
}

// Membership must be explicit in both the hazard layer and its feature.
// Keep separate names even when two entrances have the same coordinates.
const sites = new Map();
for (const x of [875, 876]) {
  for (let hazard = 1; hazard <= 5; hazard++) {
    const data = await bytes("skhb0" + hazard + "/10/" + x + "/433.geojson", x + "-433-" + hazard + ".json");
    const { features } = JSON.parse(data);
    if (!features.length) throw Error("Empty emergency site tile");
    for (const { properties: p, geometry } of features) {
      if (!p.address?.startsWith("沖縄県名護市")) continue;
      const [lng, lat] = geometry.coordinates;
      if (geometry.type !== "Point" || !p.name || p["disaster" + hazard] !== 1 ||
          !(lng > 127.8 && lng < 128.4 && lat > 26.4 && lat < 26.8)) {
        throw Error("Check source for " + p.name);
      }
      const id = [p.name, lat, lng].join("/");
      const site = sites.get(id) ?? {
        name: p.name, address: p.address, lat, lng, hazards: [], note: p.remarks || "",
      };
      if (site.address !== p.address || site.note !== (p.remarks || "")) throw Error("Inconsistent " + id);
      if (!site.hazards.includes(hazard)) site.hazards.push(hazard);
      sites.set(id, site);
    }
  }
}
if (sites.size === 0) throw Error("No Nago sites");

// Nago's city list is for tsunami. Other hazard flags come only from GSI.
// https://www.city.nago.okinawa.jp/kurashi/2018071900677/file_contents/shiteihinanjyo20260731.pdf
// Pin all reviewed rows including location, hazard membership and remarks.
// Require a new comparison instead of publishing unreviewed changes on refresh.
const records = [...sites.values()];
const digest = createHash("sha256").update(JSON.stringify(records.map(s => JSON.stringify(s)).sort())).digest("hex");
if (process.argv.includes("--review")) {
  const target = new URL("../dist/nago-review.json", import.meta.url);
  await mkdir(new URL("../dist/", import.meta.url), { recursive:true });
  await writeFile(target, JSON.stringify({ accessed, digest, records },null,2) + "\n");
  console.log("Review dist/nago-review.json against the latest municipal list. No application data changed.");
  process.exit(0);
}
if (digest !== "e7abb679ccb21388b82544e6c7ed1876c4eaa1246c1f27ce71842eb78ab99df8")
  throw Error("Nago source changed. Compare npm run recovery:data -- --review with the city list first.");
const unresolved = new Set([
  "名護第一学校給食センター職員駐車場", // No matching entry in the city list.
  "許田区津波避難目標地点", // The street number is missing from GSI.
  "羽地大橋", // The two registration points differ by about 21 m.
]);
const approved = records.filter(s => !unresolved.has(s.name));
if (approved.length !== 99) throw Error("Review city/GSI matches");

// Simplified geographic context only. Never used for hazard inference or routing.
const background = { water: [], stream: [], rail: [], labels: [] };
const rounded = a => a.map(n => Math.round(n * 100000) / 100000);
const names = new Set();
for (const [west, east, north, south] of [[3503, 3506, 1732, 1735], [3636, 3637, 1612, 1613]]) {
  for (let x = west; x <= east; x++) for (let y = north; y <= south; y++) {
    const data = await bytes("optimal_bvmap-v1/12/" + x + "/" + y + ".pbf", "base/" + x + "-" + y + ".pbf");
    const { layers } = new VectorTile(new Pbf(data[0] === 31 ? gunzipSync(data) : data));
    for (const k of ["WA", "RvrCL", "RailCL", "Anno"]) {
      const layer = layers[k];
      if (!layer) continue;
      for (let i = 0; i < layer.length; i++) {
        const { geometry: g, properties: p } = layer.feature(i).toGeoJSON(x, y, 12);
        const coords = g.coordinates;
        if (k === "Anno") {
          if (g.type !== "Point" || !p.vt_text || !within(coords) || names.has(p.vt_text)) continue;
          names.add(p.vt_text);
          background.labels.push({ lng: coords[0], lat: coords[1], name: p.vt_text });
          continue;
        }
        if (k === "WA") {
          for (const polygon of g.type === "MultiPolygon" ? coords : [coords]) {
            if (polygon[0].some(within)) background.water.push(polygon.map(ring => ring.map(rounded)));
          }
        } else {
          for (const line of g.type === "MultiLineString" ? coords : [coords]) {
            if (!line.some(within)) continue;
            background[k === "RailCL" ? "rail" : "stream"].push(line.map(rounded));
          }
        }
      }
    }
  }
}
await mkdir(output, { recursive: true });
await writeFile(new URL("nago.json", output), JSON.stringify({ accessed, sites: approved }, null, 2) + "\n");
await writeFile(new URL("background.json", output), JSON.stringify(background) + "\n");
console.log(approved.length, "reviewed sites", Object.fromEntries(Object.entries(background).map(([k, v]) => [k, v.length])));
