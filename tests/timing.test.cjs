// 端末での計測（仕様 §6・D9・D14、受け入れ基準 4）
// 実行: node --test tests/timing.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const TM = require('../src/timing.js');
const E = require('../src/engine.js');

test('時計のずれ: 往復の半分で補正、往復1秒超・逆転は捨てる', () => {
  assert.equal(TM.offsetFrom(10_500, 1000, 1200), 9400);
  assert.equal(TM.offsetFrom(10_500, 1000, 2000), 9000, '往復ちょうど1秒は使う');
  assert.equal(TM.offsetFrom(10_500, 1000, 2001), null);
  assert.equal(TM.offsetFrom(10_500, 1000, 999), null);
  assert.equal(TM.offsetFrom(undefined, 1000, 1100), null);
});

test('起点: r=0〜3 はサーバー時刻の G から、r=4 は音の時刻から', () => {
  assert.equal(TM.startPerfAt(50_000, 47_000, 100), 3100);
  assert.equal(TM.startPerfFromAudio(12, { stamp: { contextTime: 10, performanceTime: 5000 }, perfNow: 1, ctxNow: 1 }), 7000);
  assert.equal(TM.startPerfFromAudio(12, { stamp: { contextTime: 10, performanceTime: 0 }, perfNow: 100, ctxNow: 11, baseLatency: 0.01, outputLatency: 0.02 }), 1130, 'performanceTime が 0 なら使わない');
  assert.equal(TM.startPerfFromAudio(12, { perfNow: 100, ctxNow: 11 }), 1100, '遅れの値が無ければ0');
});

test('押した時刻・押せるか・cs', () => {
  assert.equal(TM.pressTime(5000.5, 5010), 5000.5);
  assert.equal(TM.pressTime(3000, 5000), 5000, '1秒以上ずれたら performance.now');
  assert.equal(TM.pressTime(undefined, 5000), 5000);
  assert.equal(TM.pressTime(0, 5000), 5000);
  assert.equal(TM.canPress(999, 1000), false); assert.equal(TM.canPress(1000, 1000), true); assert.equal(TM.canPress(5, undefined), false);
  assert.equal(TM.csAt(1000 + 10_234.6, 1000, 2), 1023);
  assert.equal(TM.csAt(1000 + 99_999, 1000, 0), 1000, '2×goal で頭打ち');
  assert.equal(TM.autoStopAt(1000, 3), 41_000);
  assert.equal(TM.csAt(TM.autoStopAt(1000, 3), 1000, 3), 4000);
});

test('送り直し: 通信エラーは1.5秒ごとに続ける、拒否・成功・場面が変わったらやめる', () => {
  assert.equal(TM.shouldRetry('error', true, 1499), false);
  assert.equal(TM.shouldRetry('error', true, 1500), true);
  assert.equal(TM.shouldRetry('denied', true, 9999), false);
  assert.equal(TM.shouldRetry('ok', true, 9999), false);
  assert.equal(TM.shouldRetry('error', false, 9999), false);
});

test('タイマー: 起点より前は null、消える時点から ?.??', () => {
  assert.equal(TM.timerText(-1, 0), null);
  assert.equal(TM.timerText(0, 0), '0.00');
  assert.equal(TM.timerText(1999, 0), '1.99');
  assert.equal(TM.timerText(2000, 0), '?.??');
  assert.equal(TM.timerText(2999, 2), '2.99');
  assert.equal(TM.timerText(3000, 3), '?.??');
});

test('ジャマ: ニセの時計の値・ニセのカウント音の時刻・出ている間', () => {
  assert.equal(TM.fakeClock(4000, 1.25), '5.00');
  assert.equal(TM.fakeClock(4000, 0.8), '3.20');
  assert.equal(TM.fakeBeepAt(2, 800, 0), 3000); assert.equal(TM.fakeBeepAt(3, 1200, 2), 5400);
  assert.equal(TM.jamaOn(2999, 2, false), false); assert.equal(TM.jamaOn(3000, 2, false), true); assert.equal(TM.jamaOn(5000, 2, true), false, '止めたら終わる');
});

test('三三七拍子の点: お手本は13拍すべて光る、本番は三・三の6拍のあと全部消える', () => {
  assert.equal(TM.dots('demo', -1).filter((d) => d === 'lit').length, 0);
  assert.equal(TM.dots('demo', 0).filter((d) => d === 'lit').length, 1);
  assert.equal(TM.dots('demo', 7000).filter((d) => d === 'lit').length, 13);
  const live = (ms) => TM.dots('live', ms);
  assert.equal(live(3000).filter((d) => d === 'lit').length, 6);
  assert.equal(live(3000)[6], 'wait', '七の点は光らない');
  assert.equal(live(6999).filter((d) => d === 'lit').length, 0, '三・三のあとは全部消える');
  assert.ok(live(3000 + TM.GONE_AFTER).every((d) => d === 'gone'));
  assert.equal(E.CLAPS[E.LIVE_CLAPS - 1], 3000);
});
