// 勝敗と再生の試験（仕様 §2〜§5、受け入れ基準 3）
// 実行: node --test tests/engine.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../src/engine.js');

const lcg = (seed) => { let x = seed >>> 0; return () => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return x / 4294967296; }; };
const T0 = 1_000_000;
const meta = (o) => Object.assign({ players: ['a', 'b'], names: { a: 'あ', b: 'い' }, host: 'a', jama: false, ver: E.ENGINE_VER, createdAt: T0 }, o || {});
const goalMs = (r) => E.ROUNDS[r].goal * 10;

test('ラウンド表（原本 §2）', () => {
  assert.deepEqual(E.ROUNDS.map((r) => r.goal), [500, 700, 1000, 2000, 700]);
  assert.deepEqual(E.ROUNDS.map((r) => r.hide), [200, 200, 300, 300, 300]);
  assert.deepEqual(E.ROUNDS.map((r) => r.jama), [false, false, true, true, false]);
  assert.equal(E.CLAPS.length, 13); assert.equal(E.CLAPS[12], 7000); assert.equal(E.CLAPS[E.LIVE_CLAPS - 1], 3000);
  assert.equal(E.CS_MAX, 4000);
});

test('cs の丸め・範囲、誤差と言い方', () => {
  assert.equal(E.toCs(10234.9, 2), 1023); assert.equal(E.toCs(10235, 2), 1024);
  assert.equal(E.toCs(-5, 0), 0); assert.equal(E.toCs(999999, 0), 1000, '2×goal で頭打ち');
  assert.equal(E.errOf(1023, 2), 23); assert.equal(E.errOf(959, 2), 41);
  assert.equal(E.diffText(1023, 2), '0.23秒 おそい'); assert.equal(E.diffText(959, 2), '0.41秒 はやい'); assert.equal(E.diffText(1000, 2), 'ぴったり！');
  assert.equal(E.fmt(1023), '10.23'); assert.equal(E.fmt(5), '0.05');
  assert.equal(E.fmtAvg(100), '0.20'); assert.equal(E.fmtAvg(103), '0.21', '20.6 → 21');
});

test('ジャマのくじ: なしなら null、ありなら r2・r3 に正しい形、同じ乱数なら同じ', () => {
  assert.equal(E.drawJama(false, lcg(1)), null);
  const seen = new Set();
  for (let s = 1; s < 200; s++) {
    const j = E.drawJama(true, lcg(s));
    assert.deepEqual(Object.keys(j).sort(), ['r2', 'r3']);
    for (const k of ['r2', 'r3']) { assert.ok(E.JAMA_KINDS.includes(j[k].k)); assert.ok(E.JAMA_X[j[k].k].includes(j[k].x)); seen.add(j[k].k + ':' + j[k].x); }
    assert.equal(E.badMeta(meta({ jama: true, jm: j })), null);
  }
  assert.equal(seen.size, 5, '5通りすべて出る');
  assert.deepEqual(E.drawJama(true, lcg(7)), E.drawJama(true, lcg(7)));
  assert.equal(E.jamaOf(meta({ jama: true, jm: E.drawJama(true, lcg(3)) }), 0), null, 'ラウンド1はジャマなし');
  assert.ok(E.jamaOf(meta({ jama: true, jm: E.drawJama(true, lcg(3)) }), 2));
});

test('不正な meta で止まる', () => {
  assert.equal(E.badMeta(meta()), null);
  assert.ok(E.badMeta(meta({ players: [] })));
  assert.ok(E.badMeta(meta({ players: Array.from({ length: 11 }, (_, i) => 'p' + i), host: 'p0' })));
  assert.ok(E.badMeta(meta({ players: ['a', 'a'] })));
  assert.ok(E.badMeta(meta({ host: 'z' })));
  assert.ok(E.badMeta(meta({ jama: 'yes' })));
  assert.ok(E.badMeta(meta({ jama: true })), 'jama なのに jm なし');
  assert.ok(E.badMeta(meta({ jama: true, jm: { r2: { k: 'clock', x: 2 }, r3: { k: 'beep', x: 800 } } })), 'x が候補にない');
  assert.ok(E.badMeta(meta({ createdAt: null })));
  assert.equal(E.replay(meta({ host: 'z' }), {}).stopped, '親');
});

test('スタートの時刻 G と締め切り', () => {
  assert.equal(E.startAt(0, T0), T0 + 5000);
  assert.equal(E.startAt(4, T0), T0 + 14000);
  assert.equal(E.closeAt(3, T0), T0 + 5000 + 40000 + 3000);
  const st = E.replay(meta(), {});
  assert.equal(st.phase, 'run'); assert.equal(st.r, 0); assert.equal(st.G, T0 + 5000); assert.equal(st.deadline, T0 + 5000 + 10000 + 3000); assert.equal(st.mark, 'run:0');
});

/** 全員が goal＋d で止める記録を作って、5ラウンド通す */
function fullRec(stopsOf) {
  const log = [], stops = {};
  let t0 = T0;
  for (let r = 0; r < E.N_R; r++) {
    const G = E.startAt(r, t0);
    stops[r] = {};
    let last = t0;
    for (const [p, cs, dt] of stopsOf(r)) { const t = G + (dt != null ? dt : cs * 10 + 200); stops[r][p] = { cs, t }; last = Math.max(last, t); }
    const end = E.closeAt(r, t0);
    const close = Object.keys(stops[r]).length === 2 ? last : end;
    if (close === end) log.push({ p: 'a', k: 'to', f: 'run:' + r, t: end });
    t0 = close;
    log.push({ p: 'b', k: 'next', f: 'res:' + r, t: t0 + E.T.NEXT_MIN });
    t0 += E.T.NEXT_MIN;
  }
  return { log, stops };
}

test('5ラウンド通し: 早締め・誤差の合計・順位（20秒の誤差で決まる）', () => {
  // a: 各ラウンド +10 cs（20秒は +30）、b: -10 cs（20秒は -10）→ 合計: a=70, b=50
  const rec = fullRec((r) => [['a', E.ROUNDS[r].goal + (r === 3 ? 30 : 10)], ['b', E.ROUNDS[r].goal - 10]]);
  const st = E.replay(meta(), rec);
  assert.equal(st.phase, 'final');
  assert.equal(st.sum.a, 70); assert.equal(st.sum.b, 50);
  assert.deepEqual(st.standings.map((x) => [x.pid, x.place]), [['b', 1], ['a', 2]]);
  assert.equal(st.results[0].a.cs, 510); assert.equal(st.results[0].b.err, 10);
});

test('同点: 20秒ラウンドの誤差が小さい方が上、それも同じなら同じ順位', () => {
  // 合計はどちらも 40。a は20秒で 0、b は20秒で 40
  let st = E.replay(meta(), fullRec((r) => [['a', E.ROUNDS[r].goal + (r === 3 ? 0 : 10)], ['b', E.ROUNDS[r].goal + (r === 3 ? 40 : 0)]]));
  assert.equal(st.sum.a, 40); assert.equal(st.sum.b, 40);
  assert.deepEqual(st.standings.map((x) => [x.pid, x.place]), [['a', 1], ['b', 2]]);
  st = E.replay(meta(), fullRec((r) => [['a', E.ROUNDS[r].goal + 5], ['b', E.ROUNDS[r].goal - 5]]));
  assert.deepEqual(st.standings.map((x) => x.place), [1, 1], '全部同じなら同じ順位');
  assert.deepEqual(E.roundOrder(st, 0).map((x) => x.place), [1, 1]);
});

test('止めなかった人は 2×goal（自動）、締め切り前の to は無視、締め切りちょうどで進む', () => {
  const m = meta();
  const end = E.closeAt(0, T0);
  const stops = { 0: { a: { cs: 480, t: T0 + 9000 } } };
  let st = E.replay(m, { log: [{ p: 'a', k: 'to', f: 'run:0', t: end - 1 }], stops });
  assert.equal(st.phase, 'run', '締め切り前の to は無視'); assert.equal(st.done.a, true); assert.equal(st.done.b, false);
  st = E.replay(m, { log: [{ p: 'a', k: 'to', f: 'run:0', t: end }], stops });
  assert.equal(st.phase, 'res'); assert.equal(st.start, end);
  assert.deepEqual(st.results[0].b, { cs: 1000, err: 500, auto: true });
  assert.deepEqual(st.results[0].a, { cs: 480, err: 20, auto: false });
  assert.equal(E.replay(m, { log: [{ p: 'a', k: 'to', f: 'run:0', t: end }], stops: { 0: { a: { cs: 1000, t: T0 + 16000 } } } }).results[0].a.auto, true, '端末の自動停止（2×goal）も自動');
  st = E.replay(m, { log: [{ p: 'a', k: 'to', f: 'res:0', t: end }], stops });
  assert.equal(st.phase, 'run', '印違いの to は無視');
});

test('記録の有効な範囲: t0 より前・締め切り後・形の違う記録・参加者でない人は無視', () => {
  const m = meta();
  const end = E.closeAt(0, T0);
  const base = { log: [{ p: 'x', k: 'to', f: 'run:0', t: end }] };
  const res = (stops) => E.replay(m, Object.assign({}, base, { stops: { 0: stops } })).results[0];
  assert.equal(res({ a: { cs: 500, t: T0 - 1 } }).a.auto, true, 't0 より前');
  assert.equal(res({ a: { cs: 500, t: end } }).a.auto, true, '締め切りちょうどは無効');
  assert.equal(res({ a: { cs: 500, t: end - 1 } }).a.auto, false);
  assert.equal(res({ a: { cs: 1001, t: T0 + 6000 } }).a.auto, true, '2×goal を超える');
  assert.equal(res({ a: { cs: 5.5, t: T0 + 6000 } }).a.auto, true, '整数でない');
  assert.equal(res({ a: { cs: '500', t: T0 + 6000 } }).a.auto, true);
  assert.equal(res({ a: { cs: -1, t: T0 + 6000 } }).a.auto, true);
  assert.equal(res({ zz: { cs: 500, t: T0 + 6000 } }).zz, undefined, '参加者でない人');
});

test('早締め: 全員の有効な記録がそろった時刻で ラウンド結果へ', () => {
  const st = E.replay(meta(), { log: [], stops: { 0: { a: { cs: 500, t: T0 + 10100 }, b: { cs: 470, t: T0 + 9800 } } } });
  assert.equal(st.phase, 'res'); assert.equal(st.start, T0 + 10100); assert.equal(st.mark, 'res:0'); assert.equal(st.deadline, T0 + 10100 + E.T.RES);
});

test('next: 最短時間・参加者だけ・印違いは無視、20秒で to', () => {
  const stops = { 0: { a: { cs: 500, t: T0 + 10100 }, b: { cs: 470, t: T0 + 9800 } } };
  const s = T0 + 10100;
  const go = (log) => E.replay(meta(), { log, stops, });
  assert.equal(go([{ p: 'a', k: 'next', f: 'res:0', t: s + E.T.NEXT_MIN - 1 }]).phase, 'res', '最短時間の前');
  assert.equal(go([{ p: 'zz', k: 'next', f: 'res:0', t: s + 5000 }]).phase, 'res', '参加者でない');
  assert.equal(go([{ p: 'a', k: 'next', f: 'res:1', t: s + 5000 }]).phase, 'res', '印違い');
  const st = go([{ p: 'a', k: 'next', f: 'res:0', t: s + E.T.NEXT_MIN }]);
  assert.equal(st.phase, 'run'); assert.equal(st.r, 1); assert.equal(st.G, s + E.T.NEXT_MIN + 5000);
  assert.equal(go([{ p: 'zz', k: 'to', f: 'res:0', t: s + E.T.RES - 1 }]).phase, 'res');
  assert.equal(go([{ p: 'zz', k: 'to', f: 'res:0', t: s + E.T.RES }]).r, 1, 'to は誰でも');
  assert.equal(go([{ p: 'a', k: 'skip', f: 'res:0', t: s + 5000 }]).phase, 'res', '知らない種類');
});

test('同じ記録なら同じ状態（記録の順に依存しない場所では同じ）', () => {
  const rec = fullRec((r) => [['a', E.ROUNDS[r].goal + r], ['b', E.ROUNDS[r].goal - r]]);
  assert.deepEqual(E.replay(meta(), rec), E.replay(meta(), JSON.parse(JSON.stringify(rec))));
});

test('三三七拍子のラウンド: G は t0＋14秒', () => {
  const rec = fullRec((r) => [['a', E.ROUNDS[r].goal], ['b', E.ROUNDS[r].goal]]);
  rec.log = rec.log.slice(0, -1); // 最後の next を外す → r=4 の結果発表まで
  const st = E.replay(meta(), rec);
  assert.equal(st.phase, 'res'); assert.equal(st.r, 4);
  const cut = { log: rec.log, stops: { 0: rec.stops[0], 1: rec.stops[1], 2: rec.stops[2], 3: rec.stops[3] } };
  const s2 = E.replay(meta(), cut);
  assert.equal(s2.phase, 'run'); assert.equal(s2.r, 4); assert.equal(s2.G - s2.start, 14000);
});

test('殿堂の集計と殿堂入りのお知らせ', () => {
  const H = (o) => Object.assign({ tid: 't', name: 'x', by: 'x', jama: false, n: 2, sum: 100, e: { 0: 10, 1: 20, 2: 30, 3: 30, 4: 10 }, t: 1 }, o);
  const old = [
    H({ tid: 't1', name: 'ママ', by: 'm', sum: 50, e: { 0: 0, 1: 10, 2: 10, 3: 20, 4: 10 }, t: 10 }),
    H({ tid: 't2', name: 'パパ', by: 'p', sum: 50, e: { 0: 5, 1: 5, 2: 5, 3: 30, 4: 5 }, t: 20 }),
    H({ tid: 't3', name: 'ソロ', by: 's', n: 1, sum: 10, e: { 0: 0, 1: 0, 2: 0, 3: 10, 4: 0 }, t: 30 }),
    H({ tid: 't4', name: 'ジャマ', by: 'j', jama: true, sum: 5, t: 40 }),
  ];
  const sm = E.hallSummary(old, false, 'all');
  assert.deepEqual(sm.best.map((x) => x.name), ['ママ', 'パパ'], '同じ合計は古い順・ひとりで・ジャマありは入らない');
  assert.deepEqual(sm.perfect.map((x) => [x.name, x.r]), [['ママ', 0]]);
  assert.deepEqual(sm.minByRound.map((x) => x && [x.name, x.err]), [['ママ', 0], ['パパ', 5], ['パパ', 5], ['ママ', 20], ['パパ', 5]]);
  assert.equal(E.hallSummary(old, false, 'solo').perfect.length, 4);
  // このゲーム: a は合計 40（歴代ベスト更新）、7秒で 0（ぴったり）、20秒で 15（最小誤差の更新）
  const rec = fullRec((r) => [['a', E.ROUNDS[r].goal + [10, 0, 10, 15, 5][r]], ['b', E.ROUNDS[r].goal + 50]]);
  const st = E.replay(meta(), rec);
  assert.equal(st.sum.a, 40);
  const news = E.hallNews(old, 'tNEW', st, false);
  assert.deepEqual(news.map((x) => [x.pid, x.kind, x.r]), [['a', 'perfect', 1], ['a', 'best', undefined], ['a', 'round', 3]]);
  // 同じ値は更新に数えない（5秒で 0 は既にある → perfect だけ）
  assert.equal(E.hallNews(old, 'tNEW', st, true).filter((x) => x.kind === 'best').length, 0, 'ジャマありの欄は別（前の記録 5 には届かない）');
});

test('ひとり: 自己ベストと更新', () => {
  const m = meta({ players: ['s'], names: { s: 'ソロ' }, host: 's' });
  const log = [], stops = {};
  let t0 = T0;
  for (let r = 0; r < E.N_R; r++) {
    const G = E.startAt(r, t0), t = G + 5000;
    stops[r] = { s: { cs: E.ROUNDS[r].goal + 1, t } };
    t0 = t; log.push({ p: 's', k: 'next', f: 'res:' + r, t: t0 + 3000 }); t0 += 3000;
  }
  const st = E.replay(m, { log, stops });
  assert.equal(st.phase, 'final'); assert.equal(st.sum.s, 5);
  const prev = [{ tid: 'o', name: 'ソロ', by: 's', jama: false, n: 1, sum: 9, e: { 0: 1, 1: 1, 2: 1, 3: 5, 4: 1 }, t: 1 }];
  const self = E.hallNews(prev, 'tNEW', st, false).find((x) => x.kind === 'self');
  assert.deepEqual([self.prev, self.updated, self.sum], [9, true, 5]);
  const first = E.hallNews([], 'tNEW', st, false).find((x) => x.kind === 'self');
  assert.deepEqual([first.prev, first.updated], [null, true]);
});
