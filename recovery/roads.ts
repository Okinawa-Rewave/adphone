import { distance, METRES, project, scaleX, valid, type Point } from "./geo";

export type Road = {
  geometry: { type: string; coordinates: number[][] };
  properties: Record<string, string | undefined>;
};
export type Segment = {
  a: Point; b: Point; walk: boolean; road: string; width: number; steps: boolean;
};
const bucket = 0.005;
const indexOf = (n: number) => Math.floor(n / bucket);
const key = (x: number, y: number) => x * 40000 + y;
const allowed = new Set(["residential", "unclassified", "living_street", "pedestrian", "footway", "path",
  "steps", "service", "tertiary", "secondary", "primary"]);
const forbidden = new Set(["no", "private", "customers", "destination", "delivery", "use_sidepath", "agricultural"]);
export function walkable(p: Road["properties"]) {
  const h = p.highway ?? "";
  const onFoot = p.foot === "yes" || p.foot === "designated";
  if (forbidden.has(p.foot ?? "") || forbidden.has(p.access ?? "") ||
      p.motorroad === "yes" || p.construction || p.proposed || p.indoor === "yes" || p.area === "yes" ||
      p.access?.includes("permit") || p["access:conditional"] || p["foot:conditional"] ||
      p.service === "driveway" || p.service === "parking_aisle" || p.smoothness === "impassable") return false;
  if (["trunk", "cycleway", "track"].includes(h)) return onFoot;
  if (!allowed.has(h)) return false;
  if (["primary", "secondary"].includes(h) &&
      ["no", "separate"].includes(p.sidewalk ?? "") && !onFoot) return false;
  return true;
}

export class Streets {
  private buckets = new Map<number, Segment[]>();
  constructor(features: Road[]) {
    const points = new Map<string, Point>();
    function vertex([lng, lat]: number[]) {
      const id = lng + ":" + lat;
      let p = points.get(id);
      if (!p) {
        p = { lng, lat };
        points.set(id, p);
      }
      return p;
    }
    for (const { properties: p, geometry } of features) {
      if (geometry.type !== "LineString" || !p.highway || ["proposed", "construction"].includes(p.highway)) continue;
      const walk = walkable(p);
      const width = /^(primary|secondary|motorway|trunk)$/.test(p.highway) ? 3 :
        /^(residential|unclassified|tertiary|living_street)$/.test(p.highway) ? 2 : 1;
      let a: Point | undefined;
      for (const coord of geometry.coordinates) {
        const b = vertex(coord);
        if (a && a !== b && valid(a) && valid(b) && distance(a, b) <= 1500) {
          const s: Segment = { a, b, walk, width, road: p.name || "", steps: p.highway === "steps" };
          for (let x = indexOf(Math.min(a.lng, b.lng)); x <= indexOf(Math.max(a.lng, b.lng)); x++) {
            for (let y = indexOf(Math.min(a.lat, b.lat)); y <= indexOf(Math.max(a.lat, b.lat)); y++) {
              const k = key(x, y);
              const group = this.buckets.get(k);
              if (group) group.push(s);
              else this.buckets.set(k, [s]);
            }
          }
        }
        a = b;
      }
    }
  }
  near(p: Point, w: number, h = w) {
    if (!valid(p)) return [];
    const dx = Math.min(w / scaleX(p), 0.15);
    const dy = Math.min(h / METRES, 0.15);
    const result = new Set<Segment>();
    for (let x = indexOf(p.lng - dx); x <= indexOf(p.lng + dx); x++) {
      for (let y = indexOf(p.lat - dy); y <= indexOf(p.lat + dy); y++) {
        for (const s of this.buckets.get(key(x, y)) ?? []) {
          if (Math.max(s.a.lng, s.b.lng) >= p.lng - dx && Math.min(s.a.lng, s.b.lng) <= p.lng + dx &&
              Math.max(s.a.lat, s.b.lat) >= p.lat - dy && Math.min(s.a.lat, s.b.lat) <= p.lat + dy) result.add(s);
        }
      }
    }
    return [...result];
  }
}

let data: Streets | undefined;
export function streets() {
  data ??= new Streets(require("../assets/roads_all.json").features);
  return data;
}

export function snap(p: Point, segments: Segment[], maxGap: number) {
  let closest: { edge: Segment; point: Point; gap: number } | undefined;
  const dx = maxGap / scaleX(p);
  const dy = maxGap / METRES;
  for (const edge of segments) {
    const { a, b } = edge;
    if (Math.max(a.lng, b.lng) < p.lng - dx || Math.min(a.lng, b.lng) > p.lng + dx ||
        Math.max(a.lat, b.lat) < p.lat - dy || Math.min(a.lat, b.lat) > p.lat + dy) continue;
    const { point, gap } = project(p, a, b);
    if (gap <= maxGap && (!closest || gap < closest.gap)) closest = { edge, point, gap };
  }
  return closest;
}
