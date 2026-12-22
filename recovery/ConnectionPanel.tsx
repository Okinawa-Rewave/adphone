import React, { useState } from "react";
import { Text, View } from "react-native";
import { Bluetooth, CheckCircle2, CircleHelp, MessageCircle, RadioTower, RefreshCw, Send, Users, Wifi } from "lucide-react-native";
import { DETAILS, type Contact, type Internet } from "./contact";
import { MESSAGES, type Field, type Action, type PlatformFeed } from "./field";
import { ageLabel } from "./geo";
import { Button, C, Notice, s } from "./ui";

function Row({ title, value, icon: Icon }: {title: string; value: string; icon: typeof Wifi}) {
  return <View style={s.row}><Icon color={C.muted} size={18} />
    <Text style={[s.body,s.fill]}>{title}</Text>
    <Text style={[s.title, { fontSize: 14, flexShrink: 1 }]}>{value}</Text>
  </View>;
}

const STATE = {
  sending: "局に送信中", queued: "局が受付", sent: "局が送信・到達未確認",
  relayed: "中継あり・宛先の到達は未確認", delivered: "相手局が受領・既読は不明",
  waiting: "未達・局で再送待ち", failed: "送れませんでした",
};
export function ReceiptStatus({ field, now }: { field: Field; now: number }) {
  const r = field.receipt;
  if (!r && !field.error) return null;
  const status = r && r.session === field.radio.session ? field.radio.deliveries[r.key]?.state : undefined;
  const action = r?.action === "share" ? "エリア共有" : r?.action === "message" ? "全体連絡" : "個別確認";
  const waiting = r && now-r.at > 60_000 && (!status || ["sending","queued","sent"].includes(status));
  return <Notice icon={status === "delivered" ? CheckCircle2 : CircleHelp}
    tone={field.error || status === "failed" ? "warning" : status === "delivered" ? "good" : "muted"}>
    {field.error || (action + "　" + (waiting ? "応答を確認できません" : status ? STATE[status] : "送信結果は未確認")
      + (r ? "（" + ageLabel(r.at,now) + "）" : ""))}
  </Notice>;
}

type Props = {
  field: Field; now: number; internet: Internet; condition: Contact; training: boolean;
  onTest(): void; onChat?: () => void; showGuide(): void;
  checkWeb?: PlatformFeed["checkWeb"]; cache?: PlatformFeed["cache"];
};
export function ConnectionPanel({ field, now, internet, condition, training, onTest, onChat, showGuide, checkWeb, cache }: Props) {
  const { radio: r, peers } = field;
  const { gateway: pi, connection } = r;
  const [confirm, ask] = useState<{ action: Action; value: number | string; session: number } | null>(null);
  const [notice, tell] = useState("");
  const [checking, checkingNow] = useState(false);
  const [failed, unknown] = useState(false);
  const online = training ? condition === "heard" || condition === "ack" : peers.online;
  const busy = field.busy || field.sendWait > 0;
  const first = peers.active.find(p => p.known);
  const ok = (fn: () => Promise<void>) => {
    tell("");
    fn().catch(() => tell("Bluetoothの設定を確認してください。"));
  };
  const yes = () => {
    if (confirm && confirm.session === r.session) void field.send(confirm.action, confirm.value);
    ask(null);
  };
  const names = { connected: online ? "局と接続中" : "局の情報を待機", connecting: "接続中", scanning: "検索中", disconnected: "未接続" };
  const meta = training ? (online ? 2 : null) : peers.otherPhones;
  return <View style={s.stack}>
    <Text style={s.body}>{DETAILS[condition]}</Text>
    <View style={[s.border, {gap:12}]}>
      <Row icon={Wifi} title="インターネット" value={internet === "up" ? "接続あり" : internet === "down" ? "圏外" : "未確認"} />
      <Row icon={Bluetooth} title="アドフォン" value={training ? online ? "局と接続中" : "未接続" : names[connection]} />
      <Row icon={Users} title="同じ局のほかのスマホ" value={meta == null ? "不明" : meta+" 台"} />
      <Row icon={RadioTower} title="直接受信した他局" value={training ? online ? "1 局" : "未確認" :
        !online || !r.sampledAt || now - r.sampledAt > 45_000 ? "未確認" : peers.direct + " 局"} />
      {online && <Text style={s.caption}>電波の受信は直近2分が対象です。スマホの台数は人の数や安全を示しません。</Text>}
    </View>
    {training ? <>
      {online ? <Button label="相手局の応答を試す" icon={RadioTower} onPress={onTest} /> :
        <Button label="避難経路を確認" onPress={showGuide} />}
      <Notice>訓練中のため、接続・送信はすべて仮の動作です。</Notice>
    </> : <>
      {!!(r.fault || notice) && <Notice tone="warning">{r.fault || notice}</Notice>}
      {checkWeb && <View style={s.group}>
        <Button tone="outline" label={checking ? "確認中…" : "ネット接続を確かめる"} icon={Wifi}
          disabled={checking} onPress={async () => {
            checkingNow(true);
            try { unknown(!await checkWeb()); } finally { checkingNow(false); }
          }} />
        <Text style={s.caption}>{failed ? "配布サイトからの応答を確認できません。ほかの通信が可能な場合もあります。" :
          "この配布サイトとの通信を試します。位置情報は送りません。結果は20秒間表示します。"}</Text>
      </View>}
      {connection === "disconnected" && <Button label="近くのアドフォンを探す" icon={Bluetooth} onPress={() => ok(r.scan)} />}
      {connection === "scanning" && <Notice icon={Bluetooth}>近くの局を検索中です。表示された接続先を確認してください。</Notice>}
      {connection === "connecting" && <Notice>アドフォンに接続しています。</Notice>}
      {(connection === "scanning" || connection === "disconnected") && r.devices.map(d =>
        <Button key={d.id} tone="outline" label={(d.name || "アドフォン") + " に接続"} onPress={() => ok(() => r.connect(d.id))} />)}
      {connection === "connected" && <>
        {!pi && <Notice tone="warning">局の情報を待っています。受信できない場合は切断して、対応する局に接続し直してください。</Notice>}
        {pi && <View style={s.group}>
          <Text style={s.title}>接続局　{typeof pi.name === "string" ? pi.name : ""} #{pi.addr}</Text>
          <Text style={s.caption}>他局の受信　{peers.active.length} 局　／　一覧更新 {ageLabel(r.sampledAt, now)}</Text>
        </View>}
        <View style={s.row}>
          <Button label="再確認" icon={RefreshCw} tone="soft" small grow onPress={() => ok(r.requestNodes)} />
          <Button label="切断" tone="outline" small grow onPress={() => ok(r.disconnect)} />
        </View>
        <ReceiptStatus field={field} now={now} />
        {field.sendWait > 0 && <Text style={s.caption}>混雑を抑えるため、あと{field.sendWait}秒で次の送信ができます。</Text>}
        {confirm && confirm.session === r.session ? <View style={s.border}>
          <Text style={s.title}>{confirm.action === "probe" ? "局 #" + confirm.value + " に確認を送りますか？" :
            "「" + confirm.value + "」を全体に送りますか？"}</Text>
          <Text style={s.caption}>{confirm.action === "probe" ?
            "位置や文章を含まない短い確認です。届かない場合は局から後で再送されることがあります。" :
            "このグループの全員が読めます。位置は含みません。遅れて届いたり、局に保存されたりすることがあります。"}</Text>
          <View style={s.row}><Button tone="outline" grow small label="やめる" onPress={() => ask(null)} />
            <Button grow small label="送信する" icon={Send} disabled={busy} onPress={yes} /></View>
        </View> : <>
          {pi?.routing === "routed" && first ? <View style={s.group}>
            <Text style={s.eyebrow}>最近聞こえた局へ、応答を確認</Text>
            {peers.active.filter(p => p.known).slice(0,4).map(p => <Button tone="outline" key={p.addr}
              label={"#" + p.addr + (p.name ? " " + p.name : "") + " に確認" + (p.direct ? "（直接）" : "")}
              disabled={busy} onPress={() => ask({ action:"probe", value:p.addr, session:r.session })} />)}
          </View> : <Text style={s.caption}>個別の応答確認には、対応する設定と、鍵を登録した他局の新しい受信記録が必要です。</Text>}
          {pi?.group === true && <View style={s.group}>
            <Text style={s.eyebrow}>全体に短く連絡</Text>
            <View style={s.wrap}>{MESSAGES.map(text => <Button key={text} label={text} small tone="outline"
              disabled={busy} onPress={() => ask({ action:"message", value:text, session:r.session })} />)}</View>
          </View>}
        </>}
      </>}
      {field.chats.length > 0 && <View style={s.group}>
        <Text style={s.eyebrow}>全体連絡の受信・直近10分</Text>
        {field.chats.map((m, i) => <Text key={i} style={s.body}>{ageLabel(m.at, now)}　{m.text}</Text>)}
      </View>}
      {onChat && <Button label={online ? "アドフォンでチャット" : "地域チャットを開く"} icon={MessageCircle}
        tone="outline" onPress={onChat} />}
      {cache && <Notice tone={cache === "unavailable" ? "warning" : "muted"}>
        {{file:"ファイル版です。道路と避難先のデータはこのファイルに入っています。",
          ready:"このブラウザに地図を保存しました。閲覧データの削除で消えることがあります。",
          saving:"圏外での再表示に備えて地図を保存中です。",
          unavailable:"圏外で再表示できるか未確認です。ページを開いたままにするかファイル版を使ってください。"}[cache]}
      </Notice>}
    </>}
  </View>;
}
