/* 体内時計王: 音の合成（Web Audio。音源ファイルは使わない。仕様 docs/01_spec.md §6）
 * play(ctx, dest, kind, when) で予約し、鳴る長さ（秒）を返す。サーバー時刻→AudioContext の時刻の換算もここ（端末の時刻への換算は timing.js）。
 * ブラウザでは window.TAU、Node では module.exports。 */
(function (root) {
  'use strict';
  const isNode = typeof module !== 'undefined' && module.exports;
  const TINY = 0.0001;
  const freq = (m) => 440 * Math.pow(2, (m - 69) / 12);

  function gainNode(ctx, dest, v) { const g = ctx.createGain(); g.gain.setValueAtTime(v == null ? 1 : v, 0); g.connect(dest); return g; }
  function osc(ctx, type, f, dest, t0, t1) { const o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(f, t0); o.connect(dest); o.start(t0); o.stop(t1); return o; }
  function env(g, t0, a, p, d) { g.gain.setValueAtTime(TINY, t0); g.gain.linearRampToValueAtTime(p, t0 + a); g.gain.exponentialRampToValueAtTime(TINY, t0 + a + d); }
  function filter(ctx, type, f, q, dest) { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.setValueAtTime(f, 0); if (q != null) b.Q.setValueAtTime(q, 0); b.connect(dest); return b; }
  let noiseBuf = null;
  function noise(ctx, dest, t0, t1) {
    if (!noiseBuf || noiseBuf.sampleRate !== ctx.sampleRate) {
      const n = Math.floor(ctx.sampleRate * 1);
      noiseBuf = ctx.createBuffer(1, n, ctx.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    }
    const s = ctx.createBufferSource(); s.buffer = noiseBuf; s.loop = true; s.connect(dest); s.start(t0); s.stop(t1); return s;
  }
  /** 短い音（音の高さ m、長さ d 秒） */
  function tone(ctx, out, type, m, t, d, p) { const g = gainNode(ctx, out, 0); env(g, t, 0.005, p == null ? 1 : p, d); osc(ctx, type, freq(m), g, t, t + d + 0.02); }

  const S = {};
  const DUR = {};
  // 3・2・1 の「ピッ」と、スタートの「ポーン」（テレビの時報風）
  S.pi = (ctx, out, t) => tone(ctx, out, 'sine', 81, t, 0.12); DUR.pi = 0.15;
  S.pon = (ctx, out, t) => { tone(ctx, out, 'sine', 93, t, 0.9); tone(ctx, out, 'sine', 81, t, 0.9, 0.4); }; DUR.pon = 0.95;
  // ニセのカウント音（本物の「ピッ」より少し低く短い）
  S.fake = (ctx, out, t) => tone(ctx, out, 'square', 76, t, 0.07, 0.5); DUR.fake = 0.1;
  // 手拍子（帯域を絞ったノイズを2回重ねる）
  S.clap = (ctx, out, t) => {
    for (const [d, p] of [[0, 0.7], [0.012, 1], [0.024, 0.6]]) {
      const g = gainNode(ctx, out, 0); env(g, t + d, 0.001, p, 0.09);
      noise(ctx, filter(ctx, 'bandpass', 1400, 1.2, g), t + d, t + d + 0.12);
    }
  }; DUR.clap = 0.15;
  // 止めたときの「カチッ」
  S.click = (ctx, out, t) => { const g = gainNode(ctx, out, 0); env(g, t, 0.001, 1, 0.03); noise(ctx, filter(ctx, 'highpass', 3000, 0.7, g), t, t + 0.05); tone(ctx, out, 'square', 96, t, 0.03, 0.3); }; DUR.click = 0.06;
  // お題の発表のジングル（明るい上行）
  S.jingle = (ctx, out, t) => { [72, 76, 79, 84].forEach((m, i) => { tone(ctx, out, 'square', m, t + i * 0.11, 0.18, 0.35); tone(ctx, out, 'triangle', m - 12, t + i * 0.11, 0.2, 0.6); }); }; DUR.jingle = 0.6;
  // ドラムロール（2秒）＋ジャン
  S.drum = (ctx, out, t) => {
    const g = gainNode(ctx, out, 0);
    g.gain.setValueAtTime(TINY, t); g.gain.linearRampToValueAtTime(0.25, t + 0.2); g.gain.linearRampToValueAtTime(0.8, t + 1.9); g.gain.exponentialRampToValueAtTime(TINY, t + 2.0);
    const trem = ctx.createGain(); trem.gain.setValueAtTime(0.5, t); trem.connect(g);
    const l = ctx.createOscillator(); l.frequency.setValueAtTime(18, t); const lg = ctx.createGain(); lg.gain.setValueAtTime(0.5, t); l.connect(lg); lg.connect(trem.gain); l.start(t); l.stop(t + 2.0);
    noise(ctx, filter(ctx, 'bandpass', 600, 0.8, trem), t, t + 2.0);
    const c = gainNode(ctx, out, 0); env(c, t + 2.0, 0.002, 1, 0.6); noise(ctx, filter(ctx, 'highpass', 2500, 0.5, c), t + 2.0, t + 2.7); // シンバル
    tone(ctx, out, 'sine', 43, t + 2.0, 0.4, 0.9); // ドン
  }; DUR.drum = 2.7;
  // ファンファーレ（ぴったり賞）
  S.fanfare = (ctx, out, t) => {
    const notes = [[67, 0, 0.14], [67, 0.15, 0.14], [67, 0.3, 0.14], [72, 0.45, 0.7], [76, 0.45, 0.7], [79, 0.45, 0.7]];
    for (const [m, d, len] of notes) { const g = gainNode(ctx, out, 0); env(g, t + d, 0.02, 0.5, len); osc(ctx, 'sawtooth', freq(m), filter(ctx, 'lowpass', 3000, 0.7, g), t + d, t + d + len + 0.05); }
  }; DUR.fanfare = 1.3;
  // 音のテスト
  S.test = (ctx, out, t) => { tone(ctx, out, 'sine', 81, t, 0.12); tone(ctx, out, 'sine', 93, t + 0.3, 0.5); }; DUR.test = 0.85;

  const VOL = { pi: 0.35, pon: 0.35, fake: 0.25, clap: 0.9, click: 0.4, jingle: 0.3, drum: 0.6, fanfare: 0.28, test: 0.35 };
  const KINDS = Object.keys(S);

  /** 予約して鳴らす。戻り値: 鳴る長さ（秒） */
  function play(ctx, dest, kind, when) {
    if (!S[kind]) throw new Error('知らない音: ' + kind);
    S[kind](ctx, gainNode(ctx, dest, VOL[kind]), when);
    return DUR[kind];
  }

  /**
   * サーバー時刻 serverT を AudioContext の時刻に直す。serverNow: いまのサーバー時刻（ms）、ctxNow: ctx.currentTime（秒）
   * 過ぎていれば: lateOk（ms）以内なら今すぐ、それより遅れたら null（鳴らさない）
   */
  function toCtxTime(serverT, serverNow, ctxNow, lateOk) {
    const d = (serverT - serverNow) / 1000;
    if (d >= 0) return ctxNow + d;
    return -d * 1000 <= (lateOk == null ? 300 : lateOk) ? ctxNow : null;
  }
  const api = { freq, KINDS, DUR, VOL, play, toCtxTime };
  if (isNode) module.exports = api;
  else root.TAU = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
