import { describe, expect, it } from "vitest";
import { CELL, TTL, around, cellFor, contact, currentAck, decodeZone, encodeZone, latestByCell, network, observe,
  peerSummary, recent, record, type Receiver, type Zone } from "./contact";
import { START } from "./drill";
import type { Fix } from "./geo";

const now = 1797902400000;
const fix: Fix = { ...START, accuracy:6, at:now, source:"gps" };
const empty: Receiver = { connection:"disconnected", gateway:null, clients:null, sampledAt:0,
  nodes:[], scanEmptyAt:0 };
const ready: Receiver = { ...empty, connection:"connected", gateway:{addr:1}, clients:3, sampledAt:now };
const observed: Receiver = { ...ready, nodes:[
  { addr:1,direct_sec:0 }, { addr:2, direct_sec:23 }, {addr:2,heard_sec:2}, {addr:4,heard_sec:10},
  { addr:5, seen_sec:121,t_ok:2250 }, {addr:6, seen_sec:-20}, {addr:65535, seen_sec:0},
] };

describe("communication evidence", () => {
  it("rejects old HELLO status frames, receipts for other sessions, stations and group posts", () => {
    const radio = { ...ready, session:2, deliveries:{ job:{state:"delivered" as const, updatedAt:now-1000} } };
    const probe = { action:"probe" as const, key:"job", at:now-2000, gateway:1, to:2, session:2 };
    expect(currentAck(radio,probe,now)).toBe(now-1000);
    for (const value of [null, {...probe, action:"share" as const}, {...probe,action:"message" as const},
      {...probe,session:1}, {...probe,gateway:2}, {...probe,to:65535}, {...probe,to:1}, {...probe,key:"other"},
      {...probe,at:now-60001}, {...probe,at:now}]) expect(currentAck(radio,value,now)).toBe(0);
    expect(currentAck({...radio,connection:"disconnected"},probe,now)).toBe(0);
    expect(currentAck({...radio,deliveries:{job:{state:"relayed",updatedAt:now}}},probe,now)).toBe(0);
  });
  it("keeps untested internet access unknown", () => {
    expect(network(true,null)).toBe("unknown");
    expect(network(true,false)).toBe("down");
    expect(network(false,true)).toBe("down");
    expect(network(true,true)).toBe("up");
  });
  it("distinguishes local BLE, a radio reception, and a fresh individual ACK", () => {
    expect(contact(ready,"unknown",now)).toBe("local");
    expect(contact(observed,"unknown",now)).toBe("heard");
    expect(contact(observed,"unknown",now,now-30_000)).toBe("ack");
    expect(contact(observed,"unknown",now,now-60_001)).toBe("heard");
    expect(contact(observed,"unknown",now,now+1)).toBe("heard");
  });
  it("does not turn denied permission, pending scan or a cancelled picker into an outage", () => {
    expect(contact(empty,"unknown",now)).toBe("unknown");
    expect(contact(empty,"down",now)).toBe("netDown");
    expect(contact({...empty,connection:"scanning",scanEmptyAt:now},"down",now)).toBe("netDown");
    expect(contact({...empty,scanEmptyAt:now},"down",now)).toBe("gap");
    expect(contact({...empty,scanEmptyAt:now},"down",now+31_000)).toBe("netDown");
  });
  it("excludes self, old, repeated and invalid nodes and never infers phones from hops", () => {
    const summary = peerSummary(observed,now);
    expect(summary.active.map(p=>p.addr)).toEqual([2,4]);
    expect(summary.direct).toBe(1);
    expect(summary.otherPhones).toBe(2);
    expect(peerSummary({...observed,clients:null},now).otherPhones).toBeNull();
    expect(peerSummary({...observed,clients:0},now).otherPhones).toBeNull();
    expect(peerSummary({...observed,connection:"disconnected"},now).active).toEqual([]);
    expect(peerSummary(observed,now+45_001).active).toEqual([]);
  });
  it("takes a shorter Pi freshness threshold and elapsed time into account", () => {
    const node = {...ready, nodes:[{addr:15,direct_sec:16,t_ok:20}]};
    expect(peerSummary(node,now+4000).direct).toBe(1);
    expect(peerSummary(node,now+4001).direct).toBe(0);
  });
});

describe("coarse area codes", () => {
  const code = encodeZone(fix,"ack",now,"1234abcd")!;
  const zone = decodeZone(code,now)!;
  it("retains only the ~200 m cell, minute, signal type and a single-use nonce", () => {
    expect(code).toBe("ADZN|1|" + Math.floor(now/60_000) + "|63989,13295|A|1234abcd");
    expect(code.length).toBeLessThanOrEqual(60);
    expect(code).not.toContain(String(fix.lat));
    expect(code).not.toContain(String(fix.lng));
    expect(zone.cell).toBe(cellFor(fix).cell);
    expect(zone.kind).toBe("ack");
    expect(zone.at % 60_000).toBe(0);
    expect(Math.abs(zone.lng - fix.lng)).toBeLessThanOrEqual(CELL/2);
  });
  it("does not place a previous reply in a new cell while walking", () => {
    expect(observe({...fix, lng:128}, "ack", now, now-10_000)).toBeNull();
    expect(observe(fix, "internet", now, now-4_000)).toBeNull();
    expect(observe(fix, "internet", now, now+1)).toBeNull();
    expect(observe(fix, "ack", now, now)?.at).toBe(now);
  });
  it("never shares manual, training, expired, future, invalid, or uncertain fixes", () => {
    for (const p of [null, {...fix,source:"manual" as const}, {...fix,source:"drill" as const}, {...fix,accuracy:51},
      {...fix,at:now-20_001}, {...fix,at:now+1000}, {...fix,lat:91}, {...fix,lng:NaN}, {...fix,accuracy:0}]) {
      expect(encodeZone(p,"ack",now,"1234abcd")).toBeNull();
      expect(observe(p,"heard",now)).toBeNull();
    }
    expect(observe(fix,"unknown",now)).toBeNull();
  });
  it("rejects expired or future reports, invalid coordinates and unrecognized types", () => {
    expect(decodeZone(code,zone.at+TTL)).toBeNull();
    expect(decodeZone(code,zone.at-1)).toBeNull();
    for (const bad of [code+"!", code+"\n",code.replace("63989","99999"),code.replace("|A|","|X|"),
      code.replace("ADZN","ADCH"),code.replace("13295","45000"),""]) expect(decodeZone(bad,now)).toBeNull();
  });
  it("accepts received area reports as hints only, not as local radio evidence", () => {
    const p = decodeZone(encodeZone(fix,"heard",now,"aaaaaaaa")!,now)!;
    expect(p.kind).toBe("present");
    expect(around([p],fix,now)).toEqual([p]);
    expect(around([p,p],fix,now)).toEqual([p]);
    expect(around([p],null,now)).toEqual([]);
    expect(around([p],{...fix,lng:120},now)).toEqual([]);
    expect(around([{...p,source:"manual"}],fix,now)).toEqual([]);
  });
  it("ages and deduplicates, giving newer outage data precedence over earlier success", () => {
    const local: Zone = {...zone,kind:"gap",source:"mine",at:now+1};
    const all = record(record([zone],zone,now),local,now+1);
    expect(all).toHaveLength(2);
    expect(latestByCell(all,now+1)).toEqual([local]);
    expect(latestByCell(all.reverse(),now+1)).toEqual([local]);
    expect(recent(all,now+TTL+1)).toEqual([]);
  });
});
