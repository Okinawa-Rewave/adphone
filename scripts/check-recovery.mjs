// Browser integration tests. Uses a local installed Chrome/Edge. No packets leave the simulator.
import { strict as assert } from "node:assert";
import { chromium } from "playwright-core";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const jsFile = new URL("./serve-recovery.mjs", import.meta.url);
const server = spawn(process.execPath, [fileURLToPath(jsFile)], {
  windowsHide:true, env:{ ...process.env, PORT:"0" }, stdio:["ignore","pipe","inherit"],
});
let browser;
let failures = [];
try {
  const [line] = await once(server.stdout,"data");
  const root = String(line).match(/http:\/\/127\.0\.0\.1:\d+\//)?.[0];
  assert(root);
  browser = await chromium.launch({ channel:process.env.RECOVERY_BROWSER || "chrome", headless:true });
  async function open(width, height, url = root, prepare = async () => {}) {
    const context = await browser.newContext({ viewport:{width,height}, locale:"ja-JP", isMobile:width<800, hasTouch:true });
    const p = await context.newPage();
    p.setDefaultTimeout(7500);
    p.on("pageerror", err => failures.push(err.message));
    p.on("console", msg => { if (msg.type() === "error") failures.push(msg.location().url + " " + msg.text().slice(0,150)); });
    p.on("request", req => {
      if (!req.url().startsWith(root) && !req.url().startsWith("file:") && !req.url().startsWith("data:"))
        failures.push("Unexpected request: " + new URL(req.url()).origin);
    });
    await prepare(p);
    await p.goto(url);
    await p.getByText("アドフォン", {exact:true}).first().waitFor();
    const click = (name,role="button") => p.getByRole(role, {name,exact:true}).tap();
    const see = text => p.getByText(text).first().waitFor();
    const body = () => p.locator("body").innerText();
    return { context,p,click,see,body };
  }
  for (const [width,height] of [[320,568],[390,844],[667,375],[768,1024],[1024,768],[1366,900]]) {
    const { context,p,click,see,body } = await open(width,height);
    await see("徒歩道 約370 m");
    await see("青線の始点から北東方向に約20 m");
    await click("道順の目安を見る");
    await see("終点から先の道と入口は未確認");
    await click("通信記録");
    await see("選んだ区画の通信記録");
    await see("相手局の応答　2分前");
    assert.equal(await p.getByRole("tab",{name:"周囲",exact:true}).getAttribute("aria-selected"), "true");
    await click("この区画を地図で見る");
    if (width<900 && (width<620 || height>=580)) await click("詳細に戻る");
    await click("現在地とルートを表示");
    await click("避難先","tab");
    await click("道順の目安を見る");
    await click("道順を閉じる");
    if (width===390) {
      await p.touchscreen.tap(118,276);
      await see("選んだ区画の通信記録");
      await see("ネット圏外・局未発見");
      await click("避難先","tab");
    }
    const map = await p.getByTestId("offline-map").boundingBox();
    assert(map.width >= 300 && map.height > 165, JSON.stringify(map));
    assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await click("拡大");
    await click("縮小");
    await click("現在地とルートを表示");
    await click("通行止め");
    await see("徒歩道 約590 m");
    await click("規制解除");
    await see("徒歩道 約370 m");
    await click("100 m 進む"); await see("徒歩道 約270 m");
    await click("100 m 進む"); await see("徒歩道 約170 m");
    await click("100 m 進む"); await see("ほかの局を受信"); await see("徒歩道 約70 m");
    await click("通信","tab");
    await click("相手局の応答を試す"); await see("相手局の応答あり");
    await click("100 m 進む"); await see("終点付近");
    await click("訓練を最初から");
    await click("周囲","tab"); await see("近くで");
    await click("実際に使う");
    await see("GPSを使う");
    assert.equal(new URL(p.url()).hash, "#live");
    assert(!(await body()).includes("徒歩道 約370 m"));
    await click("地図で指定"); await click("名護"); await click("ここを出発点に");
    await click("地震"); await see("指定緊急避難場所の候補");
    await see("市の一覧は津波向けです");
    await click("使い方と出典"); await see("名護市の避難先一覧を開く");
    await click("閉じる");
    await click("階段を除く","checkbox");
    assert.equal(await p.getByRole("checkbox",{name:"階段を除く"}).getAttribute("aria-checked"),"true");
    await click("階段を除く","checkbox");
    await click("通れない場所を指定"); await click("ここを避ける");
    await see("直前の指定を戻す");
    await p.getByText("直前の指定を戻す").tap();
    await click("地図で指定"); await click("渋谷"); await click("ここを出発点に");
    await see("指定を確認できる場所がありません");
    await click("通信","tab");
    await see("このブラウザに地図を保存しました");
    await context.setOffline(true);
    await p.reload({waitUntil:"domcontentloaded"});
    await see("GPSを使う");
    await see("現在地は未確認");
    await see("ネット圏外");
    assert(!(await body()).includes("訓練用の通信"));
    assert(!(await body()).includes("出発点を手動指定中"));
    await click("地図で指定"); await click("名護"); await click("ここを出発点に");
    await click("地震"); await see("指定緊急避難場所の候補");
    await context.close();
    console.log(width,height,"walk, obstruction, ACK simulation, manual start, offline reload OK");
  }

  // Deliberately control both GPS and the wire. The mock is injected by the test runner,
  // never bundled in the user-facing page. Check exactly which bytes leave the phone.
  const { p,context,click,see,body } = await open(390,844,root+"#live",async p => {
    await p.addInitScript(() => {
      const ctl = window.demoWire = { messages:[], locations:0, remove:0, devices:0 };
      const nativeNow = Date.now;
      let elapsed = 0;
      Date.now = () => nativeNow() + elapsed;
      ctl.advance = ms => { elapsed += ms; ctl.location(); };
      Object.defineProperty(navigator,"geolocation",{value:{
        watchPosition(ok, bad) {
          ctl.locations++;
          ctl.location = (lat=26.5905, lng=127.9795, accuracy=7, timestamp=Date.now()) =>
            ok({ coords:{latitude:lat,longitude:lng,accuracy}, timestamp });
          ctl.deny = () => bad({code:1});
          ctl.location();
          return ctl.locations;
        },
        clearWatch() { ctl.remove++; },
      }});
      const rx = new EventTarget(), meta = new EventTarget(), dev = new EventTarget();
      rx.startNotifications = meta.startNotifications = async () => {};
      meta.readValue = async () => new DataView(new Uint8Array([3]).buffer);
      const frame = (kind, id, body) => {
        const raw = typeof body === "string" ? new TextEncoder().encode(body) : new Uint8Array(body);
        const buf = new Uint8Array(raw.length+10);
        buf.set([2,kind]);
        const view = new DataView(buf.buffer);
        view.setUint32(2,id);
        view.setUint16(6,kind===1?22:11);
        view.setUint16(8,65535);
        buf.set(raw,10);
        for (let i=0; i<buf.length; i+=177) {
          const part = buf.slice(i, i+177);
          const chunk = new Uint8Array(3+part.length);
          chunk.set([173,0,i/177+(i+177<buf.length?128:0)]);
          chunk.set(part,3);
          rx.value=new DataView(chunk.buffer);
          rx.dispatchEvent(new Event("characteristicvaluechanged"));
        }
      };
      ctl.rx = text => frame(1,5,text);
      const tx = { writeValueWithResponse:async chunk => {
        if(chunk[0]!==173 || chunk[2]!==0 || chunk[3]!==2 || !chunk[1]) throw Error("invalid chunk");
        const v=new DataView(chunk.buffer,chunk.byteOffset+3,chunk.length-3);
        const kind=v.getUint8(1);
        if(kind===3) {
          frame(4,0,JSON.stringify({addr:11,name:"West",routing:"routed",group:true}));
          ctl.rx(["ADZN",1,Math.floor(Date.now()/60000),"63990,13296","A","12ab34ef"].join("|"));
        }
        if(kind===5) frame(6,0,JSON.stringify([22,33].map((addr,i)=>({
          addr, name:i?"Hill":"East", seen_sec:2, direct_sec:i?null:2,t_ok:180,known:true,heard_sec:2,
        }))));
        if(kind===1) {
          const dest=v.getUint16(8), text=new TextDecoder().decode(chunk.slice(13));
          ctl.messages.push({dest,text});
          if(dest===65535) ctl.rx(text);
          frame(2,v.getUint32(2),[dest===65535?3:4,1]);
        }
      }};
      const service={getCharacteristic:async id=>({"2":tx,"3":rx,"4":meta})[id.at(-1)]};
      dev.gatt={connect:async()=>({getPrimaryService:async()=>service}),disconnect(){ctl.disconnected=true;}};
      ctl.drop=()=>dev.dispatchEvent(new Event("gattserverdisconnected"));
      Object.defineProperty(navigator,"bluetooth",{value:{requestDevice:async()=>{ctl.devices++; return dev;}}});
    });
  });
  const counts = () => p.evaluate(() => {
    const {messages,locations,devices,remove}=window.demoWire;
    return {messages,locations,devices,remove};
  });
  assert.deepEqual(await counts(),{messages:[],locations:0,devices:0,remove:0});
  await click("GPSを使う");
  await click("地震");
  await see("徒歩道 約370 m");
  await click("通信","tab");
  await click("近くのアドフォンを探す");
  await see("ほかの局を受信"); await see("2 台"); await see("1 局");
  await click("周囲","tab"); await see("近くで1区画");
  await click("連絡できず"); await see("連絡できなかった場所を");
  await click("連絡できた"); await see("連絡できた場所を");
  await click("機器がないときはコードで共有");
  await click("自分のエリアコードを表示");
  const code = await p.getByText(/^ADZN\|/).innerText();
  assert.match(code,/^ADZN\|1\|\d+\|63989,13295\|P\|[0-9a-f]{8}$/);
  const enter = p.getByRole("textbox", {name:"受け取ったエリアコード"});
  await enter.fill(code); await click("共有を地図に追加"); await see("自分のコード");
  await click("機器がないときはコードで共有");
  await enter.fill(code.replace("63989,13295","63988,13295").replace(/[^|]+$/,"badcefe5"));
  await click("共有を地図に追加"); await see("近くで2区画");
  await click("いるエリアを共有"); await click("やめる");
  assert.equal((await counts()).messages.length,0);
  await click("いるエリアを共有"); await click("1回送る"); await see("中継あり");
  let state = await counts();
  assert.equal(state.messages.length,1);
  assert.equal(state.messages[0].dest,65535);
  assert.match(state.messages[0].text,/^ADZN\|1\|\d+\|63989,13295\|P\|[0-9a-f]{8}$/);
  assert(!(await body()).includes("近くで3区画"));
  await p.evaluate(()=>window.demoWire.advance(16000));
  await click("通信","tab");
  await click("#22 East に確認（直接）"); await click("送信する");
  await see("相手局の応答あり");
  const probe = (await counts()).messages[1];
  assert.equal(probe.dest,22);
  assert.match(probe.text,/^ADCK\|1\|[0-9a-f]{8}$/);
  await p.evaluate(()=>window.demoWire.advance(16000));
  await click("無事です"); await click("送信する");
  await see("全体連絡　中継あり");
  const msg = (await counts()).messages[2];
  assert.equal(msg.dest,65535);
  assert.match(msg.text,/^ADCH\|v1\|[0-9a-f]{8}\|近くの端末\|\|\d+\|無事です$/);
  await p.evaluate(()=>window.demoWire.drop());
  await click("通信","tab"); await see("局との接続が切れました");
  await click("近くのアドフォンを探す");
  await see("ほかの局を受信");
  assert(!(await body()).includes("相手局の応答あり"));
  await click("避難先","tab");
  await p.evaluate(()=>window.demoWire.location(26.5905,127.9795,250));
  await see("位置情報が古いか誤差");
  await p.evaluate(()=>window.demoWire.location());
  await see("徒歩道 約370 m");
  await p.evaluate(()=>window.demoWire.rx("ADPH|v1|F|--|26.59050,127.97950|"+Math.floor(Date.now()/1000)+"|test"));
  await see("出発点の付近に危険報告");
  await p.evaluate(()=>window.demoWire.deny()); await see("位置情報の許可がありません");
  assert((await counts()).remove>0);
  await click("訓練する"); await click("今の地図に戻る");
  await see("位置情報の許可がありません");
  await click("訓練する"); await click("訓練に切り替える");
  assert.equal(new URL(p.url()).hash, "#drill");
  assert(await p.evaluate(()=>window.demoWire.disconnected));
  await click("100 m 進む"); await click("100 m 進む"); await click("100 m 進む");
  await click("通信","tab"); await click("相手局の応答を試す");
  assert.equal((await counts()).messages.length,3);
  await context.close();
  console.log("live interface with mocked GATT and GPS, user consent, own echo, stale fix, hazard and drill isolation OK");
  const single = await open(390,844,new URL("../dist/recovery/index.html", import.meta.url).href);
  await single.see("徒歩道 約370 m"); await single.click("100 m 進む"); await single.see("徒歩道 約270 m");
  await single.context.close();
  assert.deepEqual(failures,[]);
  console.log("offline single file, no unexpected requests or console errors OK");
} finally {
  await browser?.close();
  server.kill();
}
