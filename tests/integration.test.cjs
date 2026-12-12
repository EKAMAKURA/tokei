// 模擬 RTDB に実ルール（台帳の全ゲーム分）を載せた結合試験（仕様 §3・§7、受け入れ基準 5）
// 実行: node --experimental-eventsource --test tests/integration.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const F = require('../src/famnet.js');
const G = require('../src/game.js');
const E = require('../src/engine.js');
const { createMock } = require('./mock_rtdb.cjs');
const { combinedRules } = require(path.join(__dirname, '..', '..', 'ゲーム仕様書', 'tools', 'make_rules.cjs'));

const PASS = 'tokei結合試験の合言葉-0123456789';
let NOW = 1_000_000;
let mock, base, fk;
const lcg = (seed) => { let x = seed >>> 0; return () => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return x / 4294967296; }; };
test.before(async () => {
  fk = await F.familyKey(PASS);
  mock = createMock(combinedRules(fk), { clock: () => NOW });
  base = 'http://127.0.0.1:' + (await mock.listen());
});
test.after(() => mock.close());
test.afterEach(async () => { const c = tree().current; if (c) await G.Actions.abort(client(), c); });
const client = () => new F.DbClient(base, fk + '/' + G.ID);
const tree = () => ((mock.tree() || {})[fk] || {})[G.ID] || {};
const view = () => G.derive(tree());
const people = (n) => Array.from({ length: n }, (_, i) => ({ pid: 'p' + i, name: 'ひと' + i }));

/** 1ゲームを通す。csOf(r, pid) → 止めた cs（null なら止めない）。時間切れは duty が出す記録を書く */
async function playThrough(db, csOf) {
  for (let guard = 0; guard < 100; guard++) {
    const { table, st } = view();
    if (st.phase === 'final') return { table, st };
    if (st.phase === 'run') {
      NOW = Math.max(NOW, st.G + 1000);
      for (const p of st.P) {
        const cs = csOf(st.r, p);
        if (cs != null) { assert.ok(await G.Actions.stop(db, table.id, st.r, p, cs), p + ' の記録'); NOW += 10; }
      }
      const v = view();
      if (v.st.phase === 'run') { NOW = v.st.deadline + G.TO_GRACE; const d = G.duty(tree(), v.table, v.st, NOW); assert.equal(d.kind, 'to'); assert.ok(await G.Actions.act(db, v.table.id, d.n, { p: 'p0', k: 'to', f: d.f })); }
      continue;
    }
    NOW = st.deadline + G.TO_GRACE;
    const d = G.duty(tree(), table, st, NOW);
    assert.equal(d && d.kind, 'to', st.mark + ' で時間切れを書く');
    assert.ok(await G.Actions.act(db, table.id, d.n, { p: 'p0', k: 'to', f: d.f }));
  }
  throw new Error('終わらない');
}

for (const [n, jama] of [[1, false], [10, false], [3, true]]) {
  test(n + '人・ジャマ' + (jama ? 'あり' : 'なし') + 'で5ラウンド通し → 殿堂 → もう1回', async () => {
    const db = client();
    await G.Actions.setSettings(db, { jama });
    const on = people(n);
    const host = on[n - 1].pid;
    const tid = await G.Actions.start(db, tree(), on, host, lcg(n), NOW);
    assert.ok(tid);
    let { table, st } = view();
    assert.equal(table.meta.host, host); assert.equal(table.meta.jama, jama); assert.equal(!!table.meta.jm, jama);
    assert.equal(st.phase, 'run'); assert.equal(st.r, 0);
    // p0 は各ラウンド +3cs、p1 は止めない（自動）、ほかは -7cs
    const res = await playThrough(db, (r, p) => (p === 'p0' ? E.ROUNDS[r].goal + 3 : p === 'p1' ? null : E.ROUNDS[r].goal - 7));
    st = res.st; table = res.table;
    assert.equal(st.sum.p0, 15);
    if (n > 1) { assert.equal(st.sum.p1, E.ROUNDS.reduce((a, R) => a + R.goal, 0), '自動は誤差＝お題'); assert.ok(st.results[0].p1.auto); }
    assert.equal(st.standings[0].pid, 'p0');
    // 殿堂: duty が1人ずつ書く。二度は書けない
    for (let k = 0; k < n; k++) {
      const d = G.duty(tree(), table, st, NOW);
      assert.equal(d.kind, 'hall');
      assert.ok(await G.Actions.writeHall(db, table, st, d.pid));
      assert.equal(await G.Actions.writeHall(db, table, st, d.pid), false, '殿堂は一度だけ');
    }
    assert.equal(G.duty(tree(), table, st, NOW), null);
    const h0 = tree().hall[G.hallKey(table.id, 'p0')];
    assert.deepEqual([h0.sum, h0.n, h0.jama, F.asArray(h0.e).length], [15, n, jama, 5]);
    // もう1回: ひとりのあとは押した人だけ。親は前の親、ジャマは引き継ぐ
    const t2 = await G.Actions.after(db, tree(), table, st, 'again', 'p0', on.concat([{ pid: 'zz', name: '観戦' }]).slice(0, Math.max(n, 2)), lcg(99), NOW);
    assert.ok(t2 && t2 !== tid);
    const m2 = view().table.meta;
    assert.equal(m2.jama, jama);
    if (n === 1) assert.deepEqual(F.asArray(m2.players), ['p0'], 'ひとりのあとは1人だけ');
    else assert.equal(m2.host, host, '前の親を引き継ぐ');
    await G.Actions.abort(db, t2);
  });
}

test('早締め・記録は一度だけ・中止後は書けない', async () => {
  const db = client();
  await G.Actions.setSettings(db, { jama: false });
  const tid = await G.Actions.start(db, tree(), people(2), 'p0', lcg(5), NOW);
  let st = view().st;
  NOW = st.G + 4000;
  assert.ok(await G.Actions.stop(db, tid, 0, 'p0', 400));
  assert.equal(await G.Actions.stop(db, tid, 0, 'p0', 500), false, '記録は一度だけ');
  NOW += 300;
  assert.ok(await G.Actions.stop(db, tid, 0, 'p1', 510));
  st = view().st;
  assert.equal(st.phase, 'res', '全員そろったら早締め'); assert.equal(st.start, NOW);
  assert.deepEqual([st.results[0].p0.err, st.results[0].p1.err], [100, 10]);
  assert.ok(await G.Actions.abort(db, tid));
  assert.equal(await G.Actions.stop(db, tid, 1, 'p0', 1), false, '中止後は書けない');
  assert.equal(await G.Actions.act(db, tid, 1, { p: 'p0', k: 'to', f: 'x' }), false);
});

test('開演の同時押しは1つだけ', async () => {
  const a = client(), b = client();
  const snap = tree();
  const [r1, r2] = await Promise.all([G.Actions.start(a, snap, people(2), 'p0', lcg(1), NOW), G.Actions.start(b, snap, people(2), 'p1', lcg(2), NOW)]);
  assert.equal([r1, r2].filter(Boolean).length, 1);
  assert.equal(Object.keys(tree().tables).length, 1, '負けた側の meta は消える');
  await G.Actions.abort(a, r1 || r2);
});

test('殿堂: 最終結果の直後に「待合室へ」を押しても全員分が残る', async () => {
  const db = client();
  const tid = await G.Actions.start(db, tree(), people(3), 'p0', lcg(3), NOW);
  const { table, st } = await playThrough(db, () => null);
  assert.equal(await G.Actions.after(db, tree(), table, st, 'lobby', 'p2', people(3), lcg(4), NOW), 'lobby');
  for (const p of ['p0', 'p1', 'p2']) assert.ok(tree().hall[G.hallKey(tid, p)], p + ' の殿堂');
  assert.equal(tree().current, undefined);
});

test('殿堂: current でないゲームの分は書けない', async () => {
  const db = client();
  await G.Actions.start(db, tree(), people(1), 'p0', lcg(11), NOW);
  const a = await playThrough(db, () => null);
  await db.remove('current');
  const tidB = await G.Actions.start(db, tree(), people(1), 'p0', lcg(12), a.table.meta.createdAt);
  assert.equal(await G.Actions.writeHall(db, a.table, a.st, 'p0'), false);
  assert.equal(tree().current, tidB);
});

test('ルール: 決まっていない場所・形の違う記録は拒否', async () => {
  const db = client();
  await G.Actions.setSettings(db, { jama: true });
  const tid = await G.Actions.start(db, tree(), people(2), 'p0', lcg(6), NOW);
  const { table } = view();
  const T = 'tables/' + tid;
  const S = F.SERVER_TIME;
  await assert.rejects(db.put('junk', 1), F.DeniedError);
  await assert.rejects(db.put('settings', { jama: 'yes' }), F.DeniedError);
  await assert.rejects(db.put('settings', { jama: true, extra: 1 }), F.DeniedError);
  await assert.rejects(db.put(T + '/stops/0/p0', { cs: 4001, t: S }), F.DeniedError, 'cs の上限');
  await assert.rejects(db.put(T + '/stops/0/p0', { cs: -1, t: S }), F.DeniedError);
  await assert.rejects(db.put(T + '/stops/0/p0', { cs: 1, t: 5 }), F.DeniedError, 't はサーバー時刻');
  await assert.rejects(db.put(T + '/stops/5/p0', { cs: 1, t: S }), F.DeniedError, 'ラウンドの番号');
  await assert.rejects(db.put(T + '/stops/0/zz', { cs: 1, t: S }), F.DeniedError, '参加者でない pid');
  await assert.rejects(db.put(T + '/stops/0/p0', { cs: 1, t: S, x: 1 }), F.DeniedError);
  await assert.rejects(db.put(T + '/log/a0', { p: 'p0', k: 'skip', f: 'x', t: S }), F.DeniedError);
  await assert.rejects(db.put(T + '/meta', table.meta), F.DeniedError, 'meta の上書き');
  await assert.rejects(db.put(T + '/other', 1), F.DeniedError);
  await assert.rejects(db.put('tables/zz/meta', Object.assign({}, table.meta, { createdAt: S, jm: { r2: { k: 'boom', x: 1 }, r3: table.meta.jm.r3 } })), F.DeniedError, 'ジャマの種類');
  await db.put('tables/zz/meta', Object.assign({}, table.meta, { createdAt: S })); // 同じ形で種類だけ正しければ書ける（上の拒否が種類のせいだと確かめる）
  await db.remove('tables/zz');
  // 殿堂: 最後まで進めてから
  const { st } = await playThrough(db, () => null);
  const e = G.hallEntry(table, st, 'p0');
  await assert.rejects(db.put('hall/' + G.hallKey(tid, 'p1'), e), F.DeniedError, '名前と by が違う');
  await assert.rejects(db.put('hall/' + G.hallKey(tid, 'zz'), Object.assign({}, e, { by: 'zz' })), F.DeniedError, '参加者でない');
  await assert.rejects(db.put('hall/' + G.hallKey(tid, 'p0'), Object.assign({}, e, { sum: 99999 })), F.DeniedError, '合計の範囲');
  await assert.rejects(db.put('hall/' + G.hallKey(tid, 'p0'), Object.assign({}, e, { e: { 0: 1, 1: 1, 2: 1, 3: 1 } })), F.DeniedError, 'e の欠け');
  await assert.rejects(db.put('hall/' + G.hallKey(tid, 'p0'), Object.assign({}, e, { jama: false })), F.DeniedError, 'jama の不一致');
  assert.ok(await G.Actions.writeHall(db, table, st, 'p0'));
  await assert.rejects(db.remove('hall/' + G.hallKey(tid, 'p0')), F.DeniedError, '殿堂は消せない');
  await assert.rejects(G.Actions.start(db, Object.assign({}, tree(), { current: null }), people(11), 'p0', lcg(1), NOW), /10人まで/);
  await G.Actions.abort(db, tid);
});

test('片付け: after のあと止まったら8秒後に誰かが待合室に戻す', async () => {
  const db = client();
  const tid = await G.Actions.start(db, tree(), people(1), 'p0', lcg(8), NOW);
  await playThrough(db, () => null);
  await db.put('tables/' + tid + '/after', { k: 'again', by: 'p0', t: F.SERVER_TIME });
  const v = view();
  assert.equal(G.duty(tree(), v.table, v.st, NOW + G.AFTER_STALL - 1), null);
  assert.equal(G.duty(tree(), v.table, v.st, NOW + G.AFTER_STALL).kind, 'cleanup');
  assert.ok(await G.Actions.cleanup(db, tid));
  assert.equal(tree().current, undefined);
});
