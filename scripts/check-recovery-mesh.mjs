// Optional cross-repository test. Each phone runs the actual self-contained
// Web build. Only GPS + Web Bluetooth hardware are substituted in the pages.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

if (!process.argv[2]) throw Error("Pass a path to the Pi repository's lpwa directory");
const helper = fileURLToPath(new URL("./recovery-mesh.py", import.meta.url));
const pi = spawn(process.env.PYTHON || "python", ["-B", helper, process.argv[2]], {
  windowsHide: true, stdio: ["pipe", "pipe", "inherit"],
});
const rows = createInterface({input:pi.stdout})[Symbol.asyncIterator]();
const screens = new Map();
let steps = Promise.resolve();
const errors = [];
const exchange = command => {
  steps = steps.then(async () => {
    pi.stdin.write(JSON.stringify(command) + "\n");
    const {value, done} = await rows.next();
    if (done) throw Error("Pi simulation stopped");
    const packets = JSON.parse(value);
    for (const [addr, page] of screens) {
      await page.evaluate(({chunks,seconds}) => window.meshNotify(chunks,seconds),
        {chunks:packets[addr], seconds:command.seconds || 0});
    }
  });
  return steps;
};
let browser;
try {
  await exchange({});
  browser = await chromium.launch({ channel: process.env.RECOVERY_BROWSER || "chrome", headless: true });
  async function phone(addr) {
    const page = await browser.newPage({ viewport: {width:390,height:844}, hasTouch: true, locale: "ja-JP" });
    page.setDefaultTimeout(6000);
    page.on("pageerror", err => errors.push(err.message));
    page.on("request", req => {
      if (!/^(file|data):/.test(req.url())) errors.push("Unexpected network request");
    });
    await page.exposeFunction("piWrite", write => exchange({addr,write}));
    await page.addInitScript(n => {
      let now = Date.now(), refresh = () => {};
      Date.now = () => now;
      Object.defineProperty(navigator, "geolocation", {value:{
        watchPosition(cb) {
          refresh = () => cb({ timestamp:now, coords:{ latitude:26.5905, longitude:n === 1 ? 127.9795 : 127.9815, accuracy:6 } });
          refresh();
          return 1;
        },
        clearWatch() { refresh = () => {}; },
      }});
      const tx = {writeValueWithResponse: bytes => window.piWrite(Array.from(bytes))};
      const rx = new EventTarget(), meta = new EventTarget(), device = new EventTarget();
      meta.startNotifications = rx.startNotifications = async () => {};
      meta.readValue = async () => new DataView(Uint8Array.of(1).buffer);
      const service = { getCharacteristic:async id => ({2:tx,3:rx,4:meta})[id.at(-1)] };
      device.gatt = { connect:async () => ({getPrimaryService:async () => service}), disconnect() {} };
      Object.defineProperty(navigator, "bluetooth", {value:{requestDevice:async () => device}});
      window.meshNotify = (chunks, seconds) => {
        if (seconds) { now += seconds*1000; refresh(); }
        for (const bytes of chunks) {
          rx.value = new DataView(Uint8Array.from(bytes).buffer);
          rx.dispatchEvent(new Event("characteristicvaluechanged"));
        }
      };
    }, addr);
    await page.goto(new URL("../dist/recovery/index.html#live", import.meta.url).href);
    screens.set(addr,page);
    const click = (name, role = "button") => page.getByRole(role, {name,exact:true}).tap();
    const see = text => page.getByText(text).first().waitFor();
    const text = () => page.locator("body").innerText();
    await click("GPSを使う");
    await click("通信", "tab");
    await click("近くのアドフォンを探す");
    await see("ほかの局を受信");
    return {click,see,text};
  }
  const left = await phone(1);
  const right = await phone(3);
  await left.click("#3 Pi3 に確認");
  await left.click("送信する");
  await left.see("局が送信");
  assert(!(await left.text()).includes("相手局の応答あり"));
  await exchange({seconds:18});
  await left.see("相手局の応答あり");
  console.log("Pi 1 → 2 → 3 unicast and return ACK OK");
  await left.click("周囲","tab");
  await left.click("いるエリアを共有");
  await left.click("1回送る");
  await left.see("局が送信");
  await exchange({seconds:18});
  await left.see("中継あり");
  await right.click("周囲","tab");
  await right.see("近くで1区画");
  await right.see("ほかの端末の共有");
  assert(!(await left.text()).includes("近くで1区画"));
  assert(!(await right.text()).includes("相手局の応答あり"));
  console.log("One check-in reached the other page, no local echo or remote ACK promotion");
  await right.click("通信","tab");
  await right.click("無事です");
  await right.click("送信する");
  await right.see("局が送信");
  await exchange({seconds:18});
  await left.click("通信","tab");
  await left.see("全体連絡の受信");
  await left.see(/1分以内　無事です/);
  await exchange({seconds:12});
  // The virtual clock has advanced 66 seconds without a real 20 s poll.
  await left.see("手元の局に接続");
  await left.click("再確認");
  await left.see("ほかの局を受信");
  await left.see("#3 Pi3 に確認");
  await exchange({relay:false});
  await left.click("#3 Pi3 に確認");
  await left.click("送信する");
  await left.see("局が送信");
  await exchange({seconds:100});
  await left.see("手元の局に接続");
  assert(!(await left.text()).includes("相手局の応答あり"));
  await exchange({relay:true,seconds:1100});
  await left.see("相手局が受領");
  assert(!(await left.text()).includes("相手局の応答あり"));
  await left.click("周囲","tab"); await left.see("近くの共有は未確認");
  await right.click("周囲","tab"); await right.see("近くの共有は未確認");
  console.log("Broadcast chat OK. Old probe receipt after relay loss/restoration did not certify a current connection.");
  assert.deepEqual(errors, []);
} catch (e) {
  for (const [addr,p] of screens) console.error(addr, (await p.locator("body").innerText()).slice(-540));
  console.error(errors);
  throw e;
} finally {
  await browser?.close();
  pi.stdin.end();
  pi.kill();
}
