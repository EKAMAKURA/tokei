/* 体内時計王: 端末での計測（純粋な計算。仕様 docs/01_spec.md §6・D9・D14）
 * 端末の時刻は performance.now の物差し（ms）。サーバー時刻は ms。
 * ブラウザでは window.TTM、Node では module.exports。 */
(function (root) {
  'use strict';
  const isNode = typeof module !== 'undefined' && module.exports;
  const E = isNode ? require('./engine.js') : root.TEN;

  const RTT_MAX = 1000; // 往復がこれより長い測定は捨てる（D14）
  const STAMP_TOL = 1000; // event.timeStamp と performance.now がこれ以上ずれたら timeStamp を使わない
  const RETRY_MS = 1500;

  /** presence の書き込み1回から、サーバー時刻のずれ（ms）。使えない測定なら null */
  function offsetFrom(serverT, sentAt, gotAt) {
    if (typeof serverT !== 'number' || !(gotAt >= sentAt) || gotAt - sentAt > RTT_MAX) return null;
    return serverT - (sentAt + (gotAt - sentAt) / 2);
  }
  /** スタート G（サーバー時刻）を端末の時刻に直す */
  const startPerfAt = (G, serverNow, perfNow) => perfNow + (G - serverNow);
  /**
   * 三三七拍子: 手拍子の最初の1拍を予約した AudioContext の時刻 c0（秒）を端末の時刻に直す。
   * a: {stamp?: getOutputTimestamp() の結果, perfNow, ctxNow, baseLatency?, outputLatency?}
   */
  function startPerfFromAudio(c0, a) {
    const s = a.stamp;
    if (s && typeof s.contextTime === 'number' && typeof s.performanceTime === 'number' && s.performanceTime > 0) return s.performanceTime + (c0 - s.contextTime) * 1000;
    return a.perfNow + (c0 - a.ctxNow) * 1000 + ((a.baseLatency || 0) + (a.outputLatency || 0)) * 1000;
  }
  /** 押した時刻（event.timeStamp が使えればそれ） */
  const pressTime = (stamp, perfNow) => (typeof stamp === 'number' && stamp > 0 && Math.abs(stamp - perfNow) < STAMP_TOL ? stamp : perfNow);
  /** 押せるか（起点より前は押せない） */
  const canPress = (t, startPerf) => typeof startPerf === 'number' && t >= startPerf;
  /** 押した時刻 → cs（範囲に収める） */
  const csAt = (t, startPerf, r) => E.toCs(t - startPerf, r);
  /** 端末が自動で止める時刻（起点＋2×goal） */
  const autoStopAt = (startPerf, r) => startPerf + 2 * E.ROUNDS[r].goal * 10;
  /**
   * 送り直すか。res: 前回の結果 'ok'|'denied'|'error'、samePhase: まだその場面か、since: 前回から何 ms たったか
   */
  function shouldRetry(res, samePhase, since) {
    if (res === 'ok' || res === 'denied' || !samePhase) return false;
    return since >= RETRY_MS;
  }
  /** タイマーの表示。経過 ms → 「1.23」、消える時点からは「?.??」、起点より前は null */
  function timerText(elapsed, r) {
    if (elapsed < 0) return null;
    if (elapsed >= E.ROUNDS[r].hide * 10) return '?.??';
    return E.fmt(Math.floor(elapsed / 10));
  }
  /** ニセの時計の値（経過 ms × 倍率 → 「12.47」） */
  const fakeClock = (elapsed, x) => E.fmt(Math.floor(Math.max(0, elapsed) * x / 10));
  /** ニセのカウント音の k 番目（0から）の時刻（起点からの ms）。消えた時点から x ms ごと */
  const fakeBeepAt = (r, x, k) => E.ROUNDS[r].hide * 10 + k * x;
  /** ジャマが出ているか（消えた時点から、止めるまで） */
  const jamaOn = (elapsed, r, stopped) => !stopped && elapsed >= E.ROUNDS[r].hide * 10;
  /**
   * 三三七拍子の点の光り方。mode 'demo'（お手本: 13拍すべて）／'live'（本番: 三・三の6拍だけ。3.0秒のあとは全部消す）
   * elapsed: 最初の1拍からの ms。戻り値: 13個の 'lit'（鳴った）|'wait'（まだ）|'gone'（消えた）
   */
  const GONE_AFTER = 400; // 最後に鳴らす拍からこれだけたったら点を消す
  function dots(mode, elapsed) {
    const live = mode === 'live';
    const lastSounded = E.CLAPS[E.LIVE_CLAPS - 1];
    return E.CLAPS.map((c, i) => {
      if (live && i >= E.LIVE_CLAPS) return elapsed >= lastSounded + GONE_AFTER ? 'gone' : 'wait';
      if (live && elapsed >= lastSounded + GONE_AFTER) return 'gone';
      return elapsed >= c ? 'lit' : 'wait';
    });
  }

  const api = { RTT_MAX, STAMP_TOL, RETRY_MS, GONE_AFTER, offsetFrom, startPerfAt, startPerfFromAudio, pressTime, canPress, csAt, autoStopAt, shouldRetry, timerText, fakeClock, fakeBeepAt, jamaOn, dots };
  if (isNode) module.exports = api;
  else root.TTM = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
