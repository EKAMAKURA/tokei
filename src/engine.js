/* 体内時計王: 進行の再生と勝敗（純粋な計算。仕様 docs/01_spec.md §2〜§5）
 * 全端末が同じ meta と記録から同じ状態を出す。端末の時刻・presence は見ない。
 * ブラウザでは window.TEN、Node では module.exports。 */
(function (root) {
  'use strict';
  const isNode = typeof module !== 'undefined' && module.exports;

  const ENGINE_VER = 1;
  const MIN_PLAYERS = 1, MAX_PLAYERS = 10;
  // ラウンド（仕様 §2）。goal・hide は 1/100 秒（cs）
  const ROUNDS = [
    { goal: 500, hide: 200, jama: false, label: '第1ラウンド', name: '5秒' },
    { goal: 700, hide: 200, jama: false, label: '第2ラウンド', name: '7秒' },
    { goal: 1000, hide: 300, jama: true, label: '第3ラウンド', name: '10秒' },
    { goal: 2000, hide: 300, jama: true, label: '第4ラウンド', name: '20秒' },
    { goal: 700, hide: 300, jama: false, label: '最終ラウンド', name: '三三七拍子', rhythm: true },
  ];
  const N_R = ROUNDS.length;
  const TIE_ROUND = 3; // 同点のときに見る 20秒ラウンド（仕様 D10）
  // LEAD: run の始まり→スタート G（r=0〜3）、LEAD_RHYTHM: r=4（お手本つき）、DEMO: お手本の最初の1拍、
  // GRACE: 通信の遅れのぶん、NEXT_MIN: 「次へ」が効くまで、RES: ラウンド結果の長さ、DRUM: ドラムロール
  const T = { LEAD: 5000, LEAD_RHYTHM: 14000, DEMO: 2500, GRACE: 3000, NEXT_MIN: 3000, RES: 20000, DRUM: 2000 };
  const CLAPS = [0, 500, 1000, 2000, 2500, 3000, 4000, 4500, 5000, 5500, 6000, 6500, 7000]; // 三三七拍子（ms、最初の1拍から）
  const LIVE_CLAPS = 6; // 本番で鳴らすのは「三・三」の6拍（3.0秒まで）
  const JAMA_KINDS = ['clock', 'beep', 'shake'];
  const JAMA_X = { clock: [1.25, 0.8], beep: [800, 1200], shake: [0] };
  const JAMA_NAMES = { clock: 'ニセの時計', beep: 'ニセのカウント音', shake: '画面のいたずら' };
  const KINDS = ['next', 'to'];
  const CS_MAX = 2 * Math.max(...ROUNDS.map((r) => r.goal)); // 4000（ルールの上限）

  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const jamaKey = (r) => 'r' + r;

  /** ジャマのくじ（jama なしなら null）。rnd: 0〜1 の乱数 */
  function drawJama(jama, rnd) {
    if (!jama) return null;
    const out = {};
    ROUNDS.forEach((R, r) => {
      if (!R.jama) return;
      const k = JAMA_KINDS[Math.min(JAMA_KINDS.length - 1, Math.floor(rnd() * JAMA_KINDS.length))];
      const xs = JAMA_X[k];
      out[jamaKey(r)] = { k, x: xs[Math.min(xs.length - 1, Math.floor(rnd() * xs.length))] };
    });
    return out;
  }
  /** ラウンド r のジャマ（無ければ null） */
  const jamaOf = (meta, r) => (meta && meta.jama && ROUNDS[r] && ROUNDS[r].jama && meta.jm ? meta.jm[jamaKey(r)] || null : null);

  /** meta が正しくなければ理由の文字列 */
  function badMeta(meta) {
    if (!meta) return 'meta';
    const ps = Array.from(meta.players || []), n = ps.length;
    if (n < MIN_PLAYERS || n > MAX_PLAYERS || new Set(ps).size !== n || !ps.every((p) => typeof p === 'string' && p)) return '参加者';
    if (!ps.includes(meta.host)) return '親';
    if (typeof meta.jama !== 'boolean') return 'ジャマ';
    if (meta.jama) {
      for (let r = 0; r < N_R; r++) {
        if (!ROUNDS[r].jama) continue;
        const j = meta.jm && meta.jm[jamaKey(r)];
        if (!j || !JAMA_KINDS.includes(j.k) || !JAMA_X[j.k].includes(j.x)) return 'ジャマ';
      }
    }
    if (typeof meta.createdAt !== 'number') return '時刻';
    return null;
  }

  /** 測った ms → cs（0〜2×goal に収めた整数） */
  const toCs = (ms, r) => Math.max(0, Math.min(2 * ROUNDS[r].goal, Math.round(ms / 10)));
  const errOf = (cs, r) => Math.abs(cs - ROUNDS[r].goal);
  /** cs を「10.23」の形に */
  const fmt = (cs) => (Math.max(0, Math.round(cs)) / 100).toFixed(2);
  /** 誤差の言い方（「0.23秒 おそい」「0.41秒 はやい」「ぴったり！」） */
  function diffText(cs, r) {
    const d = cs - ROUNDS[r].goal;
    if (d === 0) return 'ぴったり！';
    return fmt(Math.abs(d)) + '秒 ' + (d > 0 ? 'おそい' : 'はやい');
  }
  /** 平均（cs、小数あり）→「0.20」 */
  const fmtAvg = (sum) => (Math.round(sum / N_R) / 100).toFixed(2);

  /** スタートの時刻 G（サーバー時刻） */
  const startAt = (r, t0) => t0 + (ROUNDS[r].rhythm ? T.LEAD_RHYTHM : T.LEAD);
  /** 記録を受け付ける終わり（これより前の t だけ有効）＝ to が効く時刻 */
  const closeAt = (r, t0) => startAt(r, t0) + 2 * ROUNDS[r].goal * 10 + T.GRACE;

  /** 記録の stop → 形が正しければ {cs, t}、だめなら null */
  function cleanStop(r, raw) {
    if (!raw || typeof raw.t !== 'number' || !Number.isInteger(raw.cs) || raw.cs < 0 || raw.cs > 2 * ROUNDS[r].goal) return null;
    return { cs: raw.cs, t: raw.t };
  }

  /**
   * 記録から状態を出す。rec = { log[], stops{r:{pid:raw}} }
   * st: phase 'run'|'res'|'final'、r、start、G（run のとき）、deadline、mark、stopped
   *     results[r] = {pid: {cs, err, auto}}、sum{pid}、stopped_[pid]（今のラウンドで有効な記録があるか）
   */
  function replay(meta, rec) {
    rec = rec || {};
    const st = { phase: 'run', r: 0, start: meta && meta.createdAt, G: null, stopped: null, P: [], names: {}, results: [], sum: {}, done: {} };
    const bad = badMeta(meta);
    if (bad) { st.stopped = bad; return finish(st); }
    const P = meta.players.slice();
    st.P = P; st.names = Object.assign({}, meta.names || {});
    for (const p of P) st.sum[p] = 0;
    const log = rec.log || [], stopRec = rec.stops || {};
    const begin = (phase, t) => { st.phase = phase; st.start = t; st.G = phase === 'run' ? startAt(st.r, t) : null; };
    begin('run', meta.createdAt);
    const validStops = () => {
      const raw = stopRec[st.r] || {}, out = {}, end = closeAt(st.r, st.start);
      for (const p of P) {
        const x = cleanStop(st.r, raw[p]);
        if (x && x.t >= st.start && x.t < end) out[p] = x;
      }
      return out;
    };
    const closeRun = (t) => {
      const v = validStops(), res = {};
      for (const p of P) {
        const max = 2 * ROUNDS[st.r].goal;
        const cs = v[p] ? v[p].cs : max;
        const auto = cs === max; // 記録なし、または端末が 2×goal で自動で止めた（仕様 §2）
        res[p] = { cs, err: errOf(cs, st.r), auto };
        st.sum[p] += res[p].err;
      }
      st.results[st.r] = res;
      begin('res', t);
    };
    const nextRound = (t) => {
      if (st.r + 1 >= N_R) { begin('final', t); return; }
      st.r += 1; begin('run', t);
    };
    /** 全員の有効な記録がそろった時刻（そろっていなければ null） */
    const allIn = () => {
      const v = validStops();
      let mx = -Infinity;
      for (const p of P) { if (!v[p]) return null; mx = Math.max(mx, v[p].t); }
      return mx;
    };
    const settle = (t) => {
      if (st.phase !== 'run') return;
      const c = allIn();
      if (c != null && c <= t) closeRun(c);
    };

    for (const a of log) {
      if (!a || typeof a.t !== 'number' || !KINDS.includes(a.k)) continue;
      settle(a.t);
      if (st.phase === 'final') break;
      if (a.f !== markOf(st)) continue;
      if (a.k === 'to') {
        if (a.t < deadlineOf(st)) continue;
        if (st.phase === 'run') closeRun(a.t); else nextRound(a.t);
        continue;
      }
      if (st.phase === 'res' && P.includes(a.p) && a.t >= st.start + T.NEXT_MIN) nextRound(a.t);
    }
    settle(Infinity);

    if (st.phase === 'run') { const v = validStops(); for (const p of P) st.done[p] = !!v[p]; }
    if (st.phase === 'final') st.standings = standings(st);
    return finish(st);
  }
  function markOf(st) {
    if (st.phase === 'run' || st.phase === 'res') return st.phase + ':' + st.r;
    return 'final';
  }
  function deadlineOf(st) {
    if (st.phase === 'run') return closeAt(st.r, st.start);
    if (st.phase === 'res') return st.start + T.RES;
    return null;
  }
  function finish(st) {
    st.mark = markOf(st);
    st.deadline = st.stopped ? null : deadlineOf(st);
    return st;
  }

  /** 順位をつける。list: [{pid, key:[比べる数…]}]（小さいほど上。全部同じなら同じ順位）→ place を足して返す */
  function placeBy(list) {
    list.sort((a, b) => { for (let i = 0; i < a.key.length; i++) if (a.key[i] !== b.key[i]) return a.key[i] - b.key[i]; return 0; });
    let place = 0;
    list.forEach((x, i) => { if (i === 0 || x.key.some((v, j) => v !== list[i - 1].key[j])) place = i + 1; x.place = place; });
    return list;
  }
  /** 最終の順位: 合計 → 20秒ラウンドの誤差（同じなら同じ順位。並びは参加者の順）。[{pid, sum, tie, place}] */
  function standings(st) {
    const list = st.P.map((p) => ({ pid: p, sum: st.sum[p] || 0, tie: st.results[TIE_ROUND] ? st.results[TIE_ROUND][p].err : 0 }));
    list.forEach((x) => { x.key = [x.sum, x.tie]; });
    return placeBy(list);
  }
  /** ラウンド r の順位（誤差だけ）。[{pid, cs, err, auto, place}] */
  function roundOrder(st, r) {
    const res = st.results[r];
    return placeBy(st.P.map((p) => Object.assign({ pid: p, key: [res[p].err] }, res[p])));
  }
  /** 途中の順位（ここまでの合計）。[{pid, sum, place}] */
  function runningOrder(st) {
    return placeBy(st.P.map((p) => ({ pid: p, sum: st.sum[p] || 0, key: [st.sum[p] || 0] })));
  }

  // ---- 殿堂（仕様 §5・D13） ----
  const isHallEntry = (x) => x && typeof x.sum === 'number' && typeof x.n === 'number' && typeof x.jama === 'boolean' && x.e && typeof x.by === 'string';
  const errsOf = (x) => ROUNDS.map((_, r) => { const v = x.e[r] != null ? x.e[r] : x.e[String(r)]; return typeof v === 'number' ? v : null; });
  /** 殿堂の欄（ジャマ・みんなで／ひとりで）で絞る。who: 'all'（n≥2）|'solo'（n=1） */
  const hallFilter = (entries, jama, who) => entries.filter((x) => isHallEntry(x) && x.jama === jama && (who === 'solo' ? x.n === 1 : x.n >= 2));
  /** 殿堂の表示用の集計。{perfect:[{name, r, t}], best:[entry…5], minByRound:[entry+err | null]} */
  function hallSummary(entries, jama, who) {
    const list = hallFilter(entries, jama, who);
    const perfect = [];
    for (const x of list) errsOf(x).forEach((e, r) => { if (e === 0) perfect.push({ name: x.name, by: x.by, r, t: x.t || 0 }); });
    perfect.sort((a, b) => b.t - a.t || a.r - b.r);
    const older = (a, b) => (a.t || 0) - (b.t || 0) || cmp(a.by, b.by); // 同じ値なら t の古い順 → by の文字列順
    const best = list.slice().sort((a, b) => a.sum - b.sum || older(a, b)).slice(0, 5);
    const minByRound = ROUNDS.map((_, r) => {
      let top = null;
      for (const x of list) { const e = errsOf(x)[r]; if (e == null) continue; if (!top || e < top.err || (e === top.err && older(x, top) < 0)) top = Object.assign({}, x, { err: e }); }
      return top;
    });
    return { perfect: perfect.slice(0, 20), best, minByRound };
  }
  /**
   * 殿堂入りのお知らせ（D13）。entries: 殿堂の全件、tid: このゲーム、st: final の状態、jama
   * [{pid, kind:'perfect'|'best'|'round'|'self', r?, sum?, prev?}]
   */
  function hallNews(entries, tid, st, jama) {
    const who = st.P.length === 1 ? 'solo' : 'all';
    const before = hallFilter(entries, jama, who).filter((x) => x.tid !== tid);
    const out = [];
    for (const p of st.P) st.results.forEach((res, r) => { if (res && res[p].err === 0) out.push({ pid: p, kind: 'perfect', r }); });
    const prevBest = before.reduce((m, x) => Math.min(m, x.sum), Infinity);
    const mine = st.standings || standings(st);
    const top = mine.reduce((m, x) => Math.min(m, x.sum), Infinity);
    if (top < prevBest) for (const x of mine) if (x.sum === top) out.push({ pid: x.pid, kind: 'best', sum: x.sum });
    ROUNDS.forEach((_, r) => {
      const prev = before.reduce((m, x) => { const e = errsOf(x)[r]; return e == null ? m : Math.min(m, e); }, Infinity);
      const now = Math.min(...st.P.map((p) => st.results[r][p].err));
      if (now < prev && now > 0) for (const p of st.P) if (st.results[r][p].err === now) out.push({ pid: p, kind: 'round', r, err: now });
    });
    if (who === 'solo') {
      const p = st.P[0];
      const prev = before.filter((x) => x.by === p).reduce((m, x) => Math.min(m, x.sum), Infinity);
      out.push({ pid: p, kind: 'self', sum: st.sum[p], prev: prev === Infinity ? null : prev, updated: st.sum[p] < prev });
    }
    return out;
  }

  const api = { ENGINE_VER, MIN_PLAYERS, MAX_PLAYERS, ROUNDS, N_R, TIE_ROUND, T, CLAPS, LIVE_CLAPS, JAMA_KINDS, JAMA_X, JAMA_NAMES, KINDS, CS_MAX,
    jamaKey, drawJama, jamaOf, badMeta, toCs, errOf, fmt, diffText, fmtAvg, startAt, closeAt, cleanStop, replay, markOf, deadlineOf,
    standings, roundOrder, runningOrder, hallFilter, hallSummary, hallNews, errsOf };
  if (isNode) module.exports = api;
  else root.TEN = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
