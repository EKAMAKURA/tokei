/* 体内時計王: Firebase ルール・記録の読み書き・進行の当番（仕様 docs/01_spec.md §3・§7）
 * 進行の計算は engine.js、通信の部品は famnet.js。ブラウザでは window.GAME、Node では module.exports。 */
(function (root) {
  'use strict';
  const isNode = typeof module !== 'undefined' && module.exports;
  const F = isNode ? require('./famnet.js') : root.FAMNET;
  const E = isNode ? require('./engine.js') : root.TEN;
  const ID = 'tokei'; // Firebase 上の置き場所 {家族キー}/tokei （台帳 games.json の id と同じ）

  /** Firebase ルール（{家族キー}/tokei の部分）。共通の道具（ゲーム仕様書/tools/make_rules.cjs）が全ゲーム分にまとめる */
  function rules(fk) {
    const base = fk + '/' + ID;
    const cur = "root.child('" + base + "/current').val() === $tid";
    const open = "!root.child('" + base + "/tables/' + $tid + '/after').exists()";
    const once = (extra) => '!data.exists() && ' + cur + ' && ' + open + (extra ? ' && ' + extra : '');
    const tNow = "newData.child('t').val() === now";
    const str = (p, max) => "newData.child('" + p + "').isString() && newData.child('" + p + "').val().length <= " + max;
    const optStr = (p, max) => "(!newData.child('" + p + "').exists() || (" + str(p, max) + '))';
    const enumOf = (p, vals) => '(' + vals.map((v) => "newData.child('" + p + "').val() === " + JSON.stringify(v)).join(' || ') + ')';
    const num = (p, lo, hi) => "newData.child('" + p + "').isNumber() && newData.child('" + p + "').val() >= " + lo + " && newData.child('" + p + "').val() <= " + hi;
    const bool = (p) => "newData.child('" + p + "').isBoolean()";
    const rOk = '$r.matches(/^[0-4]$/)'; // ラウンドの番号 0〜4（RTDB の正規表現で | や {n,m} を使わない）
    const only = (names, extra) => { const o = {}; for (const n of names) o[n] = { '.validate': true }; o.$other = { '.validate': false }; return Object.assign(o, extra || {}); };
    const hallTid = "newData.child('tid').val()", hallBy = "newData.child('by').val()";
    const jmOne = Object.assign({
      '.validate': "newData.hasChildren(['k','x']) && " + enumOf('k', E.JAMA_KINDS) + " && newData.child('x').isNumber()",
    }, only(['k', 'x']));
    return {
      presence: { $pid: Object.assign({ '.write': true, '.validate': "newData.hasChildren(['name','lastSeen']) && " + str('name', 12) + " && newData.child('lastSeen').isNumber() && " + optStr('icon', 20) }, only(['name', 'lastSeen', 'icon'])) },
      settings: Object.assign({ '.write': true, '.validate': "newData.hasChildren(['jama']) && " + bool('jama') }, only(['jama'])),
      current: {
        '.write': '!data.exists() || !newData.exists()',
        '.validate': "newData.isString() && root.child('" + base + "/tables/' + newData.val() + '/meta').exists()",
      },
      // 殿堂: 作るだけ（消さない・上書きしない）。current のゲームの参加者の分だけ。名前は tid_by
      hall: {
        $key: Object.assign({
          '.write': '!data.exists()',
          '.validate': "newData.hasChildren(['tid','name','by','jama','n','sum','e','t']) && " + str('tid', 40) + ' && ' + str('by', 40) +
            " && $key === " + hallTid + " + '_' + " + hallBy +
            " && root.child('" + base + "/current').val() === " + hallTid +
            " && root.child('" + base + "/tables/' + " + hallTid + " + '/meta/names/' + " + hallBy + ').exists()' +
            ' && ' + str('name', 24) + ' && ' + bool('jama') + ' && ' + num('n', 1, E.MAX_PLAYERS) + ' && ' + num('sum', 0, 5000) +
            ' && ' + E.ROUNDS.map((_, r) => "newData.child('e/" + r + "').exists()").join(' && ') +
            " && newData.child('jama').val() === root.child('" + base + "/tables/' + " + hallTid + " + '/meta/jama').val() && " + tNow,
        }, only(['tid', 'name', 'by', 'jama', 'n', 'sum', 't'], { e: { $r: { '.validate': rOk + ' && newData.isNumber() && newData.val() >= 0 && newData.val() <= 2000' } } })),
      },
      tables: {
        $tid: {
          '.write': '!newData.exists()', // テーブルごと消す（中止・片付け）だけ
          meta: Object.assign({
            '.write': '!data.exists()',
            '.validate': "newData.hasChildren(['players','names','host','jama','ver','createdAt']) && newData.child('players/0').exists() && !newData.child('players/" + E.MAX_PLAYERS + "').exists() && newData.child('host').isString() && " +
              bool('jama') + " && newData.child('ver').isNumber() && newData.child('createdAt').val() === now",
          }, only(['players', 'names', 'icons', 'host', 'jama', 'ver', 'createdAt'], { jm: { r2: jmOne, r3: jmOne, $other: { '.validate': false } } })),
          stops: {
            $r: {
              $pid: Object.assign({
                '.write': once(rOk + " && root.child('" + base + "/tables/' + $tid + '/meta/names/' + $pid).exists()"),
                '.validate': "newData.hasChildren(['cs','t']) && " + num('cs', 0, E.CS_MAX) + ' && ' + tNow,
              }, only(['cs', 't'])),
            },
          },
          log: {
            $n: Object.assign({
              '.write': once('$n.matches(/^a[0-9]+$/)'),
              '.validate': "newData.hasChildren(['p','k','f','t']) && " + tNow + ' && ' + str('p', 40) + ' && ' + enumOf('k', E.KINDS) + ' && ' + str('f', 20),
            }, only(['p', 'k', 'f', 't'])),
          },
          after: Object.assign({
            '.write': '!data.exists() && ' + cur,
            '.validate': "newData.hasChildren(['k','by','t']) && " + tNow + ' && ' + enumOf('k', ['lobby', 'again']) + " && newData.child('by').isString()",
          }, only(['k', 'by', 't'])),
          $other: { '.validate': false },
        },
      },
      $other: { '.validate': false },
    };
  }

  // ---- 木を読む ----
  const arr = (v) => F.asArray(v);
  /** DB の tables/{tid} を整える。meta が無ければ null */
  function parseTable(tid, raw) {
    if (!raw || !raw.meta) return null;
    const m = raw.meta;
    const meta = { players: arr(m.players), names: m.names || {}, icons: m.icons || {}, host: m.host, jama: m.jama, jm: m.jm || null, ver: m.ver, createdAt: m.createdAt };
    const stops = {};
    if (raw.stops && typeof raw.stops === 'object') for (const k of Object.keys(raw.stops)) if (/^\d+$/.test(k) && raw.stops[k]) stops[Number(k)] = raw.stops[k];
    return { id: tid, meta, log: F.seq(raw.log, 'a'), stops, after: raw.after || null };
  }
  /** 木から今のテーブルと状態。table が null なら待合室 */
  function derive(tree) {
    const tid = tree && tree.current;
    const table = tid && tree.tables ? parseTable(tid, tree.tables[tid]) : null;
    if (!table) return { table: null, st: null, verMismatch: false };
    if (table.meta.ver !== E.ENGINE_VER) return { table, st: null, verMismatch: true };
    return { table, st: E.replay(table.meta, table), verMismatch: false };
  }
  const cleanSettings = (s) => ({ jama: !!(s && s.jama === true) });
  const cut = (s, n) => Array.from(String(s)).slice(0, n).join('');
  const hallKey = (tid, pid) => tid + '_' + pid;
  /** 殿堂に残す1件（final の状態から） */
  function hallEntry(table, st, pid) {
    const e = {};
    st.results.forEach((res, r) => { e[r] = res[pid].err; });
    return { tid: table.id, name: cut(st.names[pid] || '？', 12), by: pid, jama: table.meta.jama, n: st.P.length, sum: st.sum[pid] || 0, e, t: F.SERVER_TIME };
  }

  // ---- 書く（拒否＝他の人が先に書いた → false） ----
  const tryPut = async (db, path, v) => { try { await db.put(path, v); return true; } catch (e) { return F.ignoreDenied(e); } };
  const Actions = {
    presence(db, pid, name, icon) {
      const v = { name: String(name).slice(0, 12), lastSeen: F.SERVER_TIME };
      if (icon) v.icon = String(icon).slice(0, 20);
      return db.put('presence/' + pid, v);
    },
    setSettings: (db, patch) => db.put('settings', cleanSettings(patch)),
    /**
     * はじめる。online: 参加者 [{pid,name,icon}]（並びのまま）。host: 親（押した人。もう1回なら前の親）。rnd: 乱数。now: サーバー時刻
     * 戻り値: tid（自分が始めた）/ false（先に始められた）
     */
    async start(db, tree, online, host, rnd, now) {
      const n = online.length;
      if (n < E.MIN_PLAYERS || n > E.MAX_PLAYERS) throw new Error(E.MAX_PLAYERS + '人まで遊べます（いま' + n + '人）');
      const cur = tree && tree.current;
      for (const [old, tv] of Object.entries((tree && tree.tables) || {})) {
        const made = tv && tv.meta && typeof tv.meta.createdAt === 'number' ? tv.meta.createdAt : 0;
        if (old !== cur && (now == null || made < now - 60000)) await db.remove('tables/' + old).catch(F.ignoreDenied);
      }
      const s = cleanSettings(tree && tree.settings);
      const names = {}, icons = {};
      for (const p of online) { names[p.pid] = String(p.name).slice(0, 12); if (p.icon) icons[p.pid] = p.icon; }
      const players = online.map((p) => p.pid);
      const meta = { players, names, icons, host: players.includes(host) ? host : players[0], jama: s.jama, ver: E.ENGINE_VER, createdAt: F.SERVER_TIME };
      const jm = E.drawJama(s.jama, rnd);
      if (jm) meta.jm = jm;
      const tid = F.newId();
      await db.put('tables/' + tid + '/meta', meta);
      let ok = false;
      try { await db.put('current', tid); ok = true; } catch (e) { F.ignoreDenied(e); }
      if (!ok) {
        try {
          const c2 = await db.get('current');
          if (c2 && c2 !== tid && !(await db.get('tables/' + c2 + '/meta'))) { await db.remove('current'); await db.put('current', tid); ok = true; }
        } catch (e) { F.ignoreDenied(e); }
      }
      if (!ok) { await db.remove('tables/' + tid).catch(F.ignoreDenied); return false; }
      return tid;
    },
    /** 止めた時間（一度だけ）。cs: 1/100 秒 */
    stop: (db, tid, r, pid, cs) => tryPut(db, 'tables/' + tid + '/stops/' + r + '/' + pid, { cs, t: F.SERVER_TIME }),
    /** 記録（next・to）を n 番に書く */
    act: (db, tid, n, a) => tryPut(db, 'tables/' + tid + '/log/a' + n, { p: a.p, k: a.k, f: a.f, t: F.SERVER_TIME }),
    writeHall: (db, table, st, pid) => tryPut(db, 'hall/' + hallKey(table.id, pid), hallEntry(table, st, pid)),
    /**
     * 最終結果のあと: k='lobby'／'again'。殿堂の書き残しを先に書いてから、after を先に書けた1人だけが実行。
     * もう1回は前の参加者のうち待合室にいる人と、いまいる人で（online の並び）。親は前の親を引き継ぐ（いれば）
     */
    async after(db, tree, table, st, k, pid, online, rnd, now) {
      const hall = (tree && tree.hall) || {};
      for (const p of st.P) if (!hall[hallKey(table.id, p)]) await Actions.writeHall(db, table, st, p);
      if (!(await tryPut(db, 'tables/' + table.id + '/after', { k, by: pid, t: F.SERVER_TIME }))) return false;
      if ((await db.get('current')) === table.id) await db.remove('current');
      if (k === 'lobby') return 'lobby';
      if (st.P.length === 1) online = online.filter((p) => p.pid === pid); // ひとりのあとのもう1回は押した人だけ（仕様 D7）
      const host = online.some((p) => p.pid === table.meta.host) ? table.meta.host : pid;
      const r = await Actions.start(db, Object.assign({}, tree, { current: null, settings: { jama: table.meta.jama } }), online, host, rnd, now);
      return r === false ? 'nostart' : r; // after は書けたが、次のゲームは他の人が先にはじめた
    },
    async cleanup(db, tid) {
      if ((await db.get('current')) !== tid) return false;
      await db.remove('current').catch(F.ignoreDenied);
      return true;
    },
    async abort(db, tid) {
      if ((await db.get('current')) !== tid) return false;
      await db.remove('current').catch(F.ignoreDenied);
      await db.remove('tables/' + tid).catch(F.ignoreDenied);
      return true;
    },
  };

  /**
   * この端末が今書くべき進行の記録（誰が書いてもよい）。now はサーバー時刻
   * { kind:'to', n, f } / { kind:'hall', pid } / { kind:'cleanup' } / null
   */
  const TO_GRACE = 1500, AFTER_STALL = 8000;
  function duty(tree, table, st, now) {
    if (!table || !st || st.stopped) return null;
    if (table.after) return typeof table.after.t === 'number' && now >= table.after.t + AFTER_STALL ? { kind: 'cleanup' } : null;
    if (st.deadline != null && now >= st.deadline + TO_GRACE) return { kind: 'to', n: table.log.length, f: st.mark };
    if (st.phase === 'final') {
      const hall = (tree && tree.hall) || {};
      for (const p of st.P) if (!hall[hallKey(table.id, p)]) return { kind: 'hall', pid: p };
    }
    return null;
  }

  const api = { ID, TO_GRACE, AFTER_STALL, rules, parseTable, derive, cleanSettings, hallKey, hallEntry, Actions, duty };
  if (isNode) module.exports = api;
  else root.GAME = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
