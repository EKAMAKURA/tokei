// 音の合成（仕様 §6、受け入れ基準 4）。模擬の AudioContext で、全種類が例外なく組み立てられることを確かめる。
// 本物のブラウザで例外になる使い方（指数の変化で 0 以下・時刻が負・数でない値・つないでいない音源）をここで弾く。
const test = require('node:test');
const assert = require('node:assert/strict');
const AU = require('../src/audio.js');
const E = require('../src/engine.js');

function mockCtx() {
  const log = { nodes: [], started: 0 };
  const num = (v, what) => { if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(what + ' が数でない: ' + v); };
  const param = () => ({
    value: 0,
    setValueAtTime(v, t) { num(v, 'setValueAtTime'); num(t, 't'); if (t < 0) throw new Error('負の時刻'); },
    linearRampToValueAtTime(v, t) { num(v, 'linear'); num(t, 't'); },
    exponentialRampToValueAtTime(v, t) { num(v, 'exp'); num(t, 't'); if (v <= 0) throw new Error('指数の変化で 0 以下: ' + v); },
    setTargetAtTime(v, t, c) { num(v, 'target'); num(t, 't'); num(c, 'c'); },
  });
  const node = (kind, extra) => {
    const n = Object.assign({ kind, out: [], connect(d) { if (!d) throw new Error('つなぎ先が無い'); n.out.push(d); return d; } }, extra || {});
    log.nodes.push(n); return n;
  };
  const src = (kind, extra) => node(kind, Object.assign({
    start(t) { num(t, 'start'); n0(this).startT = t; log.started++; },
    stop(t) { num(t, 'stop'); if (t < n0(this).startT) throw new Error('止める時刻が始まりより前'); },
  }, extra));
  const n0 = (x) => x;
  const ctx = {
    sampleRate: 48000, currentTime: 10, destination: node('dest'),
    createGain: () => node('gain', { gain: param() }),
    createOscillator: () => src('osc', { type: 'sine', frequency: param(), detune: param() }),
    createBiquadFilter: () => node('filter', { type: 'lowpass', frequency: param(), Q: param(), gain: param() }),
    createBuffer: (ch, len, sr) => { num(len, 'len'); return { sampleRate: sr, getChannelData: () => new Float32Array(len) }; },
    createBufferSource: () => src('buf', { buffer: null, loop: false }),
  };
  return { ctx, log };
}

/** つながり先をたどって出口に届くか（音量などのつまみ＝AudioParam につなぐ揺れの音源は、それで良しとする） */
function reachesDest(n, seen = new Set()) {
  if (n.kind === 'dest') return true;
  if (seen.has(n)) return false; seen.add(n);
  return n.out.some((d) => d && (d.kind ? reachesDest(d, seen) : typeof d.setValueAtTime === 'function'));
}

test('全種類が例外なく組み立てられ、音源は全部出口につながる', () => {
  assert.ok(AU.KINDS.length >= 9);
  for (const k of AU.KINDS) {
    const { ctx, log } = mockCtx();
    const d = AU.play(ctx, ctx.destination, k, 10.5);
    assert.ok(d > 0, k + ' の長さ');
    assert.ok(log.started > 0, k + ' は音源を鳴らす');
    for (const n of log.nodes.filter((x) => x.kind === 'osc' || x.kind === 'buf')) assert.ok(reachesDest(n), k + ' の音源が出口につながっていない');
  }
  assert.throws(() => { const { ctx } = mockCtx(); AU.play(ctx, ctx.destination, 'nope', 1); }, /知らない音/);
});

test('手拍子の時刻: お手本は13拍・本番は「三・三」の6拍（3.0秒まで）', () => {
  assert.deepEqual(E.CLAPS, [0, 500, 1000, 2000, 2500, 3000, 4000, 4500, 5000, 5500, 6000, 6500, 7000]);
  assert.deepEqual(E.CLAPS.slice(0, E.LIVE_CLAPS), [0, 500, 1000, 2000, 2500, 3000]);
  assert.equal(E.CLAPS[E.CLAPS.length - 1], E.ROUNDS[4].goal * 10, '正解は最後の1拍');
});

test('サーバー時刻 → AudioContext の時刻（先なら予約、0.3秒以内の遅れは今すぐ、それより遅れたら鳴らさない）', () => {
  assert.equal(AU.toCtxTime(2000, 1000, 5, 300), 6);
  assert.equal(AU.toCtxTime(1000, 1200, 5, 300), 5);
  assert.equal(AU.toCtxTime(1000, 1301, 5, 300), null);
});
