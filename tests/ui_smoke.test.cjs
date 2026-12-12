// 画面コードの通し試験（ブラウザ無しで実行するため、最小限の DOM 代役を使う。仕様 §8、受け入れ基準 6）
// public/index.html の script をそのまま 2 人分の独立した環境で動かす。DOM 代役はこの音ドーレだ？の試験と同じもの。模擬の AudioContext で、鳴らした音の数を数える。
// 時計: 画面の Date と模擬サーバーの時計を同じ「ずらし量 SHIFT」で進める（時間切れは画面の当番が書く）。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const F = require('../src/famnet.js');
const G = require('../src/game.js');
const E = require('../src/engine.js');
const { createMock } = require('./mock_rtdb.cjs');
const { combinedRules } = require(path.join(__dirname, '..', '..', 'ゲーム仕様書', 'tools', 'make_rules.cjs'));

let SHIFT = 0;
const RealDate = Date;
class ShiftDate extends RealDate {
  constructor(...a) { if (a.length) super(...a); else super(RealDate.now() + SHIFT); }
  static now() { return RealDate.now() + SHIFT; }
}

// ---- DOM 代役 ----
class Text { constructor(t) { this.nodeType = 3; this.data = String(t); this.parent = null; } get textContent() { return this.data; } }
class El {
  constructor(tag) { this.nodeType = 1; this.tagName = tag.toUpperCase(); this.attrs = {}; this.children = []; this.parent = null; this.ls = {}; this.style = {}; this.value = ''; this.checked = false; this.disabled = false; this._cls = new Set(); }
  get className() { return [...this._cls].join(' '); }
  set className(v) { this._cls = new Set(String(v || '').split(/\s+/).filter(Boolean)); }
  get classList() { const s = this._cls; return { toggle: (c, on) => (on ?? !s.has(c)) ? s.add(c) : s.delete(c), add: (c) => s.add(c), contains: (c) => s.has(c) }; }
  get id() { return this.attrs.id; }
  set id(v) { this.attrs.id = v; }
  set innerHTML(v) { this.children = []; this.html = String(v); }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this); }
  setAttribute(k, v) { if (k === 'value') this.value = v; else if (k === 'disabled') this.disabled = true; else if (k === 'class') this.className = v; this.attrs[k] = String(v); }
  get textContent() { return this.children.map((c) => c.textContent).join(''); }
  set textContent(v) { this.replaceChildren(new Text(v)); }
  append(...xs) { for (const x of xs) { const n = (x == null || typeof x !== 'object') ? new Text(String(x)) : x; n.parent = this; this.children.push(n); } }
  replaceChildren(...xs) { this.children = []; this.append(...xs); }
  addEventListener(t, f) { (this.ls[t] = this.ls[t] || []).push(f); }
  fire(t, ev) { for (const f of this.ls[t] || []) f(Object.assign({ type: t, target: this, preventDefault() {}, isComposing: false }, ev)); }
  all() { const out = []; const rec = (n) => { for (const c of n.children) if (c.nodeType === 1) { out.push(c); rec(c); } }; rec(this); return out; }
}
const isLocalUrl = (u) => { const h = new URL(String(u)).hostname; return h === '127.0.0.1' || h === 'localhost'; };
const localOnlyFetch = (u, o) => { if (!isLocalUrl(u)) throw new Error('試験で外部に接続しようとしました: ' + u); return globalThis.fetch(u, o); };
class LocalOnlyEventSource extends globalThis.EventSource {
  constructor(u, o) { if (!isLocalUrl(u)) throw new Error('試験で外部に接続しようとしました: ' + u); super(u, o); }
}
/** 模擬の AudioContext（いつも running。音源を start した回数を数える） */
function makeAudio(counter) {
  const param = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime() {} });
  const node = (x) => Object.assign({ connect(d) { return d; } }, x || {});
  const src = (x) => node(Object.assign({ start() { counter.n++; }, stop() {} }, x));
  return class MockAudio {
    constructor() { this.state = 'running'; this.sampleRate = 48000; this.destination = node(); this.baseLatency = 0; this.outputLatency = 0; }
    get currentTime() { return ShiftDate.now() / 1000; }
    resume() { return Promise.resolve(); }
    suspend() { return Promise.resolve(); }
    createGain() { return node({ gain: param() }); }
    createOscillator() { return src({ frequency: param() }); }
    createBiquadFilter() { return node({ frequency: param(), Q: param() }); }
    createBuffer(c, n) { return { sampleRate: 48000, getChannelData: () => new Float32Array(n) }; }
    createBufferSource() { return src({}); }
  };
}
function makeEnv(origin, errors, label) {
  const store = new Map();
  const body = new El('body');
  const appEl = new El('div'); appEl.attrs.id = 'app';
  const toastEl = new El('div'); toastEl.attrs.id = 'toast';
  body.append(appEl, toastEl);
  const timers = [];
  const u = new URL(origin);
  const loc = { hash: u.hash, search: u.search, pathname: u.pathname, origin: u.origin, hostname: u.hostname, href: u.href, reload() {} };
  const ctx = {
    console: { log() {}, warn() {}, error: (...a) => errors.push(label + ': ' + a.map((x) => (x && x.stack) || x).join(' ')) },
    document: {
      createElement: (t) => new El(t), createTextNode: (t) => new Text(t),
      getElementById: (id) => body.all().find((e) => e.id === id) || null,
      addEventListener() {}, visibilityState: 'visible', body,
    },
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    location: loc,
    history: { replaceState: () => { loc.hash = ''; } },
    navigator: {},
    confirm: () => true, prompt: () => {},
    setTimeout, clearTimeout, clearInterval,
    setInterval: (f, ms) => { const t = setInterval(f, ms); timers.push(t); return t; },
    Date: ShiftDate, performance: { now: () => ShiftDate.now() },
    URL, URLSearchParams, TextEncoder, TextDecoder, crypto: globalThis.crypto, atob, btoa, fetch: localOnlyFetch, EventSource: LocalOnlyEventSource,
    addEventListener() {},
  };
  ctx.sounds = { n: 0 };
  ctx.AudioContext = makeAudio(ctx.sounds);
  ctx.window = ctx; ctx.globalThis = ctx;
  vm.createContext(ctx);
  return { ctx, appEl, toastEl, store, stop: () => timers.forEach(clearInterval) };
}

const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((x) => x[1]);
async function until(fn, label, ms = 8000) {
  const t0 = RealDate.now();
  while (RealDate.now() - t0 < ms) { const v = fn(); if (v) return v; await new Promise((r) => setTimeout(r, 15)); }
  throw new Error('timeout: ' + label);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const btn = (env, re) => env.appEl.all().find((e) => e.tagName === 'BUTTON' && re.test(e.textContent) && !e.disabled && e.style.display !== 'none');
const anyBtn = (env, re) => env.appEl.all().find((e) => e.tagName === 'BUTTON' && re.test(e.textContent));
const has = (env, re) => re.test(env.appEl.textContent);
const noJunk = (users, where) => users.forEach((u) => assert.ok(!/null|undefined|NaN|\[object/.test(u.appEl.textContent), where + ': ' + u.name + ' の画面に null/undefined/NaN: ' + u.appEl.textContent.slice(0, 300)));

/** 見えている（祖先に display:none が無い）要素の文字に re があるか */
const shown = (env, re) => env.appEl.all().some((e) => {
  if (!e.children.some((c) => c.nodeType === 3 && re.test(c.data))) return false;
  for (let n = e; n; n = n.parent) if (n.style && n.style.display === 'none') return false;
  return true;
});

test('画面: 2人で 入口→待合室（ジャマあり）→5ラウンド→最終結果→殿堂→もう1回→中止→ひとりで遊ぶ（観戦）→殿堂', { timeout: 240000 }, async () => {
  const PASS = 'ui-tokei-pass-0123456789';
  const fk = await F.familyKey(PASS);
  const mock = createMock(combinedRules(fk), { clock: () => ShiftDate.now() });
  const dbPort = await mock.listen();
  const db = encodeURIComponent('http://127.0.0.1:' + dbPort);
  const errors = [];
  const names = ['はは', 'むすこ'];
  const users = names.map((name, i) => {
    const env = makeEnv('http://127.0.0.1:8080/tokei/?db=' + db + '&seed=42#' + encodeURIComponent(PASS), errors, name);
    env.name = name;
    if (i === 1) env.store.set('tokei.sound', 'off'); // むすこ は音なし（仕様 D8）
    for (const s of scripts) vm.runInContext(s, env.ctx, { filename: 'index.html' });
    return env;
  });
  const [mom, son] = users;
  const onUnhandled = (e) => errors.push('unhandled: ' + (e && e.stack || e));
  process.on('unhandledRejection', onUnhandled);
  const server = () => ((mock.tree() || {})[fk] || {})[G.ID] || {};
  const view = () => G.derive(server());
  const jumpTo = (serverT) => { const d = serverT - ShiftDate.now(); if (d > 0) SHIFT += d; };
  const pidOf = (u) => u.store.get('tu.pid');
  const press = (u, re, at) => { const b = anyBtn(u, re); assert.ok(b, u.name + ' のボタン ' + re); b.fire('pointerdown', { timeStamp: at }); };
  const refreshPresence = async () => {
    for (const [n, u] of users.entries()) await fetch('http://127.0.0.1:' + dbPort + '/' + fk + '/' + G.ID + '/presence/' + pidOf(u) + '.json', { method: 'PUT', body: JSON.stringify({ name: names[n], lastSeen: { '.sv': 'timestamp' } }) });
    await until(() => Object.values(server().presence || {}).every((x) => x.lastSeen >= ShiftDate.now() - 1000), '在席の書き直し');
    await sleep(100);
  };
  try {
    // 入口
    for (const u of users) {
      assert.ok(has(u, /体内時計王/) && has(u, /消音モード/), '入口');
      u.appEl.all().find((e) => e.tagName === 'INPUT').value = u.name;
      btn(u, /待合室に入る/).fire('click');
    }
    // 待合室（時計のずれが測れたらスタートが押せる。D14）
    await until(() => users.every((u) => has(u, /挑戦者　2人/) && btn(u, /スタート！（2人）/)), '待合室に2人・スタートが押せる');
    assert.ok(has(mom, /今日のお題/) && has(mom, /三三七拍子/));
    btn(son, /^あり$/).fire('click');
    await until(() => server().settings && server().settings.jama === true, 'ジャマあり');
    await until(() => users.every((u) => anyBtn(u, /^あり$/).classList.contains('on')), 'ジャマの設定が全員に出る');
    noJunk(users, '待合室');
    btn(mom, /スタート！（2人）/).fire('click');
    await until(() => view().table && users.every((u) => has(u, /第1ラウンド/) && has(u, /5\.00秒/)), '第1ラウンド');
    const meta = view().table.meta;
    assert.equal(meta.host, pidOf(mom)); assert.equal(meta.jama, true); assert.ok(meta.jm.r2 && meta.jm.r3);
    assert.ok(has(son, /音なし/), '音なしの表示');

    // ---- 第1ラウンド: スタート前は押せない → 数字 → ?.?? → 止める ----
    let st = view().st;
    const G1 = st.G;
    await until(() => has(mom, /READY/), '発表');
    press(mom, /止める！/, ShiftDate.now());
    await sleep(50);
    assert.ok(has(mom, /止めた人　0 \/ 2/), 'スタート前は押せない');
    jumpTo(st.G + 1000);
    await until(() => has(mom, /スタート！/) && /^1\.\d\d$/.test(mom.appEl.all().find((e) => e.className === 'big').textContent), '数字が動く');
    jumpTo(st.G + 2100);
    await until(() => has(mom, /\?\.\?\?/) && has(mom, /数字は2秒で消えました/), '数字が消える');
    jumpTo(st.G + 5000);
    await sleep(30);
    const pressAt = ShiftDate.now();
    press(mom, /止める！/, pressAt);
    await until(() => has(mom, /止めた！/), '止めた！');
    assert.ok(!has(mom, /止めた時間/) && mom.appEl.all().find((e) => e.className === 'big').textContent === 'STOP', '自分の時間は見せない（D5）');
    await until(() => has(son, /止めた人　1 \/ 2/), 'むすこ の画面に止めた人');
    jumpTo(st.G + 5500);
    press(son, /止める！/, ShiftDate.now());
    await until(() => view().st.phase === 'res', '早締め');
    await until(() => users.every((u) => has(u, /ドゥルルル/)), 'ドラムロール');
    assert.ok(!anyBtn(mom, /次は7秒/), 'ドラムロールの間は結果を見せない');
    st = view().st;
    const want = Math.round((pressAt - G1) / 10); // 端末の時計で測った時間（模擬では端末とサーバーの時計は同じ。ずれの推定ぶん ±2）
    assert.ok(Math.abs(st.results[0][pidOf(mom)].cs - want) <= 2, '止めた時間 ' + st.results[0][pidOf(mom)].cs + ' ≈ ' + want);
    jumpTo(st.start + E.T.DRUM + 10);
    await until(() => users.every((u) => has(u, /ここまでの誤差の合計/) && anyBtn(u, /次は7秒！/)), 'ラウンド結果');
    assert.ok(has(mom, /おそい/), '0.5秒おそい人がいる');
    assert.ok(users.every((u) => anyBtn(u, /次は7秒！/).disabled), '3秒は次へ進めない（D6）');
    noJunk(users, 'ラウンド結果');
    jumpTo(st.start + E.T.NEXT_MIN + 10);
    await until(() => btn(son, /次は7秒！/), '次へが押せる');
    btn(son, /次は7秒！/).fire('click');
    await until(() => view().st.phase === 'run' && view().st.r === 1, '第2ラウンドへ');

    // ---- 第2ラウンド: 2人とも止めない → 端末が 2×goal で自動で止める ----
    st = view().st;
    await until(() => users.every((u) => has(u, /第2ラウンド/)), '第2ラウンドの画面');
    jumpTo(st.G + 14000 + 50);
    await until(() => view().st.phase === 'res' && view().st.r === 1, '自動で止まる');
    st = view().st;
    assert.ok(users.every((u) => st.results[1][pidOf(u)].auto), '自動の印');
    jumpTo(st.start + E.T.DRUM + 10);
    await until(() => users.every((u) => has(u, /止め忘れ（自動）/)), '止め忘れ（自動）の表示');
    jumpTo(st.deadline + G.TO_GRACE + 50); // 押さなくても20秒で進む
    await until(() => view().st.phase === 'run' && view().st.r === 2, '第3ラウンドへ（時間で）');

    // ---- 第3・4ラウンド: ジャマ ----
    for (const r of [2, 3]) {
      st = view().st;
      const j = meta.jm['r' + r];
      await until(() => users.every((u) => has(u, new RegExp(E.ROUNDS[r].label))), '第' + (r + 1) + 'ラウンドの画面');
      jumpTo(st.G + 1000);
      await until(() => has(mom, /スタート！/), 'スタート');
      assert.ok(!shown(mom, /ジャマ発生！/), '消える前はジャマなし');
      jumpTo(st.G + 3200);
      await until(() => shown(mom, new RegExp('ジャマ発生！' + E.JAMA_NAMES[j.k])), 'ジャマ発生（' + j.k + '）');
      if (j.k === 'shake') assert.ok(mom.appEl.classList.contains('shake'), '画面のいたずら');
      jumpTo(st.G + E.ROUNDS[r].goal * 10);
      for (const u of users) press(u, /止める！/, ShiftDate.now());
      await until(() => view().st.phase === 'res' && view().st.r === r, '第' + (r + 1) + 'ラウンドの結果');
      assert.ok(!mom.appEl.classList.contains('shake'), '止めたら揺れは終わる');
      st = view().st;
      jumpTo(st.start + E.T.NEXT_MIN + 10);
      await until(() => btn(mom, /次は|最終結果へ/), '次へ');
      btn(mom, /次は|最終結果へ/).fire('click');
      await until(() => view().st.r === r + 1, '次のラウンドへ');
    }

    // ---- 最終ラウンド: 三三七拍子 ----
    st = view().st;
    await until(() => users.every((u) => has(u, /最終ラウンド/) && anyBtn(u, /パン！/)), '三三七拍子の画面');
    assert.ok(has(son, /音なしになっています。三三七拍子/), '音なしの注意（D8）');
    jumpTo(st.start + E.T.DEMO + 7100);
    await until(() => has(mom, /お手本|本番は/), 'お手本');
    const dots = (u) => u.appEl.all().filter((e) => e.className.split(' ').includes('dot'));
    assert.equal(dots(mom).length, 13, '点は13個');
    await until(() => dots(son).filter((e) => e.classList.contains('lit')).length === 13, '音なしでもお手本の点は光る（D9）');
    jumpTo(st.G + 2600);
    await until(() => dots(son).filter((e) => e.classList.contains('lit')).length === 5, '本番の点（2.5秒で5つ）');
    jumpTo(st.G + 3500);
    await until(() => dots(son).every((e) => e.classList.contains('gone')), '三・三のあとは点が消える');
    jumpTo(st.G + 7000);
    for (const u of users) press(u, /パン！/, ShiftDate.now());
    await until(() => view().st.phase === 'res' && view().st.r === 4, '最終ラウンドの結果');
    st = view().st;
    jumpTo(st.start + E.T.NEXT_MIN + 10);
    await until(() => btn(mom, /最終結果へ！/), '最終結果へ');
    btn(mom, /最終結果へ！/).fire('click');

    // ---- 最終結果 ----
    await until(() => users.every((u) => has(u, /今日の体内時計王は/) && has(u, /もう1回！/)), '最終結果');
    st = view().st;
    assert.equal(st.phase, 'final');
    assert.ok(has(mom, /誤差の合計/) && has(mom, /平均誤差/) && has(mom, /ラウンドごとの誤差/));
    const pids = users.map(pidOf);
    await until(() => pids.every((p) => server().hall && server().hall[G.hallKey(view().table.id, p)]), '殿堂に2人分');
    await until(() => has(mom, /殿堂に記録しました/) && has(mom, /殿堂入り：/), '殿堂入りのお知らせ');
    noJunk(users, '最終結果');
    assert.equal(son.ctx.sounds.n, 0, '音なしの端末は1つも鳴らさない（D8）');
    assert.ok(mom.ctx.sounds.n > 20, '音ありの端末は鳴る: ' + mom.ctx.sounds.n);
    const tid1 = view().table.id;
    await refreshPresence();
    btn(son, /もう1回！/).fire('click');
    await until(() => view().table && view().table.id !== tid1 && view().st.phase === 'run', 'もう1回');
    assert.equal(view().table.meta.host, pids[0], '親を引き継ぐ');
    assert.equal(view().table.meta.jama, true, 'ジャマを引き継ぐ');
    await until(() => users.every((u) => has(u, /第1ラウンド/)), 'もう1回の第1ラウンド');
    btn(son, /ゲームを中止/).fire('click');
    await until(() => users.every((u) => has(u, /挑戦者/)), '中止で待合室へ');

    // ---- ひとりで遊ぶ（もう1人は観戦。観戦の端末は鳴らさない。D2・D3） ----
    await refreshPresence();
    await until(() => btn(son, /ひとりで遊ぶ/), 'ひとりで遊ぶ');
    btn(son, /ひとりで遊ぶ/).fire('click');
    await until(() => has(son, /第1ラウンド/) && has(mom, /ただいま挑戦中/), 'ひとりで・観戦');
    assert.deepEqual(F.asArray(view().table.meta.players), [pids[1]]);
    const before = mom.ctx.sounds.n;
    st = view().st;
    jumpTo(st.G + 1000);
    await sleep(600);
    assert.equal(mom.ctx.sounds.n, before, '観戦の端末は鳴らさない（D2）');
    btn(mom, /ゲームを中止/).fire('click');
    await until(() => users.every((u) => has(u, /挑戦者/)), '観戦から中止');

    // ---- 殿堂 ----
    btn(mom, /殿堂を見る/).fire('click');
    await until(() => has(mom, /歴代ベスト/) && has(mom, /お題ごとの最小誤差/), '殿堂のページ');
    assert.ok(has(mom, /まだ記録なし/), 'ジャマなしの欄は空');
    btn(mom, /^ジャマあり$/).fire('click');
    await until(() => has(mom, /はは/) && has(mom, /むすこ/), 'ジャマありの欄に2人');
    btn(mom, /^ひとりで$/).fire('click');
    await until(() => has(mom, /まだ記録なし/), 'ひとりで の欄には出ない（U2）');
    noJunk(users, '殿堂');
    assert.deepEqual(errors, [], '画面のエラー');
  } finally {
    process.off('unhandledRejection', onUnhandled);
    users.forEach((u) => u.stop());
    await sleep(50);
    mock.close();
  }
});
