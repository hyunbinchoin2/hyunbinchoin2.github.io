/* 미니게임 공통 틀
   - 포털 로그인(같은 저장소)을 그대로 씁니다. 로그인이 안 돼 있으면 포털 로그인 뒤 돌아옵니다.
   - 화면: #/ 게임 목록과 순위 요약, #/<게임id>/<난이도> 게임 화면
   - 게임마다 games/<id>/game.js가 N2G.register(id, 게임)로 자기를 알립니다. 게임이 할 일은
     mount(칸, { puzzle, saved, onChange(상태), onSolved(답) }) → { reset(), lock(), destroy() } 뿐이고,
     시작·이어 하기·시간 재기·정답 내기·순위표는 이 파일이 맡습니다.
   - 시간과 정답은 서버(DB 함수 game_start, game_finish)가 확인합니다. 화면의 시계는 보여 주기만 합니다.
   - 단계 게임(kind: 'stage'): #/<게임id>. 게임은 mount(칸, { user, me, finish(단계, 옮긴 순서) }) → { destroy() }
   - 팀 게임(catalog의 kind: 'team'): #/<게임id> 팀 만들기·참가, #/<게임id>/<팀 코드> 팀 화면.
     팀 화면의 틀(멤버, 초대 코드, 나가기, 상태 조회 team_state, 서버 시계 맞추기)은 이 파일이 맡고,
     게임은 mount(칸, ctx) → { update(상태), destroy() }로 가운데 무대만 그립니다.
     ctx: code, serverNow(), call(DB 함수, 인자), fast(켜기), refresh(), toast(글), esc(글) */
(function () {
  'use strict';
  var C = window.PORTAL_CONFIG || {}, CATALOG = window.N2G_CATALOG || [];
  var app = document.getElementById('app');
  var LOGO = '../assets/n2soft-logo.png', SSO_KEY = 'n2g:sso-at';
  var ROLE = { admin: '관리자', maker: '서비스 담당자', member: '일반 직원' };
  var authStorage = {
    getItem: function (k) { try { var v = sessionStorage.getItem(k); return v !== null ? v : localStorage.getItem(k); } catch (e) { return null; } },
    setItem: function (k, v) { try { if (localStorage.getItem('n2portal:keep') === '1') { localStorage.setItem(k, v); sessionStorage.removeItem(k); } else { sessionStorage.setItem(k, v); localStorage.removeItem(k); } } catch (e) {} },
    removeItem: function (k) { try { localStorage.removeItem(k); sessionStorage.removeItem(k); } catch (e) {} }
  };
  var LS = {
    get: function (k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
    del: function (k) { try { localStorage.removeItem(k); } catch (e) {} }
  };
  var sb = null, me = null, games = {}, loading = {}, view = null;   // view: 지금 화면의 정리 함수들

  /* ───── 작은 도구 ───── */
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function $(sel, el) { return (el || document).querySelector(sel); }
  function fmt(ms, tenths) {
    ms = Math.max(0, ms | 0);
    var s = Math.floor(ms / 1000), m = Math.floor(s / 60), h = Math.floor(m / 60);
    var t = (h ? h + ':' + String(m % 60).padStart(2, '0') : m) + ':' + String(s % 60).padStart(2, '0');
    return tenths ? t + '.' + Math.floor((ms % 1000) / 100) : t;
  }
  // 기록 보여 주기: catalog의 score가 'points'면 점수, 아니면 시간
  function rec(game, v) {
    var cat = gameById(game);
    return cat && cat.score === 'points' ? Number(v || 0).toLocaleString('ko-KR') + '점' : fmt(v, true);
  }
  function when(iso) {
    var d = new Date(iso), now = new Date();
    if (d.toDateString() === now.toDateString()) return '오늘';
    var y = new Date(now); y.setDate(now.getDate() - 1);
    if (d.toDateString() === y.toDateString()) return '어제';
    return (d.getMonth() + 1) + '월 ' + d.getDate() + '일';
  }
  function toast(msg) {
    var t = document.createElement('div'); t.className = 'g-toast'; t.setAttribute('role', 'status'); t.textContent = msg;
    document.body.appendChild(t); setTimeout(function () { t.remove(); }, 3200);
  }
  function gameById(id) { for (var i = 0; i < CATALOG.length; i++) if (CATALOG[i].id === id) return CATALOG[i]; return null; }
  function levelOf(g, id) { for (var i = 0; i < g.levels.length; i++) if (g.levels[i].id === id) return g.levels[i]; return g.levels[0]; }

  /* ───── 서버 ───── */
  async function rpc(fn, args) {
    var r = await sb.rpc(fn, args || {});
    if (r.error) { var e = new Error(r.error.message || '요청을 처리하지 못했어요.'); e.code = r.error.code; e.status = r.status; throw e; }
    return r.data;
  }
  function setupMissing(e) { return e && (e.code === 'PGRST202' || e.code === '42883' || /function .* does not exist|Could not find the function/i.test(e.message)); }
  var api = {
    start: function (game, level) { return rpc('game_start', { p_game: game, p_level: level }); },
    resume: function (run) { return rpc('game_resume', { p_run: run }); },
    finish: function (run, answer) { return rpc('game_finish', { p_run: run, p_answer: answer }); },
    board: function (game, level, limit) { return rpc('game_board', { p_game: game, p_level: level, p_limit: limit || 20 }); }
  };
  var sapi = {   // 단계를 차례로 깨는 게임(kind: 'stage')
    me: function () { return rpc('gd_me'); },
    board: function (limit) { return rpc('gd_board', { p_limit: limit || 20 }); },
    finish: function (stage, log) { return rpc('gd_finish', { p_stage: stage, p_log: log }); }
  };
  var tapi = {   // 팀 게임
    list: function (game) { return rpc('team_list', { p_game: game }); },
    create: function (game, name) { return rpc('team_create', { p_game: game, p_name: name || null }); },
    join: function (code) { return rpc('team_join', { p_code: code }); },
    leave: function (code) { return rpc('team_leave', { p_code: code }); },
    state: function (code) { return rpc('team_state', { p_code: code }); },
    wins: function (game, limit) { return rpc('team_wins', { p_game: game, p_limit: limit || 10 }); }
  };

  /* ───── 틀(포털과 같은 머리글) ───── */
  function shell(body) {
    var mgr = me && (me.role === 'admin' || me.role === 'maker');
    return '<header class="top"><div class="wrap top-in">' +
      '<a class="brand" href="../#portal" aria-label="엔투소프트 통합 포털"><img src="' + LOGO + '" alt="N2SOFT"><i aria-hidden="true"></i><span>통합 포털</span></a>' +
      '<nav class="nav" aria-label="주요 메뉴"><a href="../#portal">서비스</a><a href="../#pick">N2 픽</a><a href="#/" aria-current="page"><span><span class="nv-l">미니</span>게임</span></a>' +
        (mgr ? '<a href="../#admin"><span>관리<span class="nv-l"> 콘솔</span></span></a>' : '') + '</nav>' +
      (me ? '<div class="me"><button class="av" type="button" id="g-av" aria-expanded="false" aria-controls="g-menu" aria-label="내 계정: ' + esc(me.name) + '">' + esc(me.name.charAt(0)) + '</button>' +
        '<div class="menu" id="g-menu" hidden><div class="m-who"><b>' + esc(me.name) + '</b><span>' + esc(me.email) + '</span><span class="m-tags"><em>' + esc(me.dept) + '</em><em>' + (ROLE[me.role] || '') + '</em></span></div>' +
        '<button class="m-out" type="button" id="g-out">로그아웃</button></div></div>' : '') +
      '</div></header><main id="main" class="gmain">' + body + '</main><footer class="foot"><div class="wrap">© N2SOFT</div></footer>';
  }
  function bindShell() {
    var av = $('#g-av'), mn = $('#g-menu');
    if (av) av.addEventListener('click', function (e) { e.stopPropagation(); var open = mn.hidden; mn.hidden = !open; av.setAttribute('aria-expanded', String(open)); });
    var out = $('#g-out');
    if (out) out.addEventListener('click', async function () { try { await sb.auth.signOut(); } catch (e) {} location.href = '../'; });
  }
  function fatal(title, msg, link) {
    app.innerHTML = shell('<div class="wrap g-fatal"><h1>' + esc(title) + '</h1><p class="lead">' + esc(msg) + '</p>' +
      (link ? '<p style="margin-top:20px"><a class="btn btn-o" href="' + esc(link[1]) + '">' + esc(link[0]) + '</a></p>' : '') + '</div>');
    bindShell();
  }

  /* ───── 순위표 ───── */
  function boardHtml(rows, opts) {
    opts = opts || {};
    if (!rows || !rows.length) return '<p class="g-empty">아직 기록이 없어요. 첫 기록의 주인공이 되어 보세요.</p>';
    var out = [], prev = 0;
    rows.forEach(function (r) {
      if (prev && r.rank > prev + 1) out.push('<li class="gap" aria-hidden="true">⋯</li>');
      prev = r.rank;
      out.push('<li class="' + (r.me ? 'me' : '') + (r.rank <= 3 ? ' top' + r.rank : '') + '">' +
        '<span class="rk">' + r.rank + '</span>' +
        '<span class="who"><b>' + esc(r.name) + (r.me ? ' <em>나</em>' : '') + '</b><small>' + esc(r.dept || '') + (opts.compact ? '' : ' · ' + (opts.unit ? opts.unit + ' ' + r.solved + '개' : r.solved + '판') + ' · ' + when(r.achieved_at)) + '</small></span>' +
        '<span class="tm">' + rec(opts.game, r.best_ms) + '</span></li>');
    });
    return '<ol class="g-board' + (opts.compact ? ' compact' : '') + '">' + out.join('') + '</ol>';
  }
  function winsHtml(rows, opts) {
    opts = opts || {};
    if (!rows || !rows.length) return '<p class="g-empty">아직 우승한 사람이 없어요. 2명 이상 함께 한 판부터 셉니다.</p>';
    var out = [], prev = 0;
    rows.forEach(function (r) {
      if (prev && r.rank > prev + 1) out.push('<li class="gap" aria-hidden="true">⋯</li>');
      prev = r.rank;
      out.push('<li class="' + (r.me ? 'me' : '') + (r.rank <= 3 ? ' top' + r.rank : '') + '"><span class="rk">' + r.rank + '</span>' +
        '<span class="who"><b>' + esc(r.name) + (r.me ? ' <em>나</em>' : '') + '</b><small>' + esc(r.dept || '') + (opts.compact ? '' : ' · 최근 ' + when(r.last_win)) + '</small></span>' +
        '<span class="tm">' + r.wins + '회</span></li>');
    });
    return '<ol class="g-board' + (opts.compact ? ' compact' : '') + '">' + out.join('') + '</ol>';
  }
  function teamsHtml(list, g, limit) {
    if (!list || !list.length) return '<p class="g-empty">지금 열린 팀이 없어요. 팀을 만들어 동료를 불러 보세요.</p>';
    return '<ul class="g-teams">' + list.slice(0, limit || 30).map(function (t) {
      var st = t.mine ? '내 팀' : t.playing ? '진행 중' : '대기 중';
      return '<li><a href="#/' + esc(g.id) + '/' + esc(t.code) + '"><span class="tn"><b>' + esc(t.name) + '</b><small>팀장 ' + esc(t.host_name || '') + ' · 접속 ' + t.online + '명</small></span>' +
        '<span class="ts' + (t.mine ? ' mine' : t.playing ? ' on' : '') + '">' + st + '</span></a></li>';
    }).join('') + '</ul>';
  }

  /* ───── 화면: 게임 목록 ───── */
  async function viewHub() {
    app.innerHTML = shell('<section class="hero"><div class="wrap phead-in"><div class="hi"><h1>미니게임</h1>' +
      '<p class="lead">쉬는 시간에 가볍게 한 판. 기록은 직원 모두가 보는 순위표에 올라갑니다.</p></div></div></section>' +
      '<div class="wrap g-hub">' + (CATALOG.length ? '' : '<p class="g-empty">지금 열려 있는 게임이 없어요.</p>') + CATALOG.map(function (g) {
        if (g.kind === 'team') return '<article class="g-card"><div class="g-card-h"><div class="g-art" aria-hidden="true">' + art(g.id) + '</div><div><h2>' + esc(g.name) + '</h2><p>' + esc(g.tagline) + '</p></div>' +
          '<a class="btn btn-p" href="#/' + esc(g.id) + '">팀 만들기·참가</a></div>' +
          '<div class="g-tops g-tops-2"><section><h3>지금 열린 팀</h3><div class="g-tlist" data-g="' + esc(g.id) + '"><p class="g-empty">불러오는 중…</p></div></section>' +
          '<section><h3>우승 순위 <span>우승 횟수</span></h3><div class="g-twins" data-g="' + esc(g.id) + '"><p class="g-empty">불러오는 중…</p></div></section></div></article>';
        if (g.kind === 'stage') return '<article class="g-card"><div class="g-card-h"><div class="g-art" aria-hidden="true">' + art(g.id) + '</div><div><h2>' + esc(g.name) + '</h2><p>' + esc(g.tagline) + '</p></div>' +
          '<a class="btn btn-p" href="#/' + esc(g.id) + '">하러 가기</a></div>' +
          '<div class="g-tops g-tops-2"><section><h3>순위 <span>총점</span></h3><div class="g-stop" data-g="' + esc(g.id) + '"><p class="g-empty">불러오는 중…</p></div></section>' +
          '<section><h3>내 기록</h3><div class="g-smine"><p class="g-empty">불러오는 중…</p></div></section></div></article>';
        return '<article class="g-card"><div class="g-card-h"><div class="g-art" aria-hidden="true">' + art(g.id) + '</div><div><h2>' + esc(g.name) + '</h2><p>' + esc(g.tagline) + '</p></div>' +
          '<a class="btn btn-p" href="#/' + esc(g.id) + '">하러 가기</a></div>' +
          '<div class="g-tops">' + g.levels.map(function (l) {
            return '<section><h3>' + esc(l.name) + ' <span>' + esc(l.note || '') + '</span></h3><div class="g-top" data-g="' + esc(g.id) + '" data-l="' + esc(l.id) + '"><p class="g-empty">불러오는 중…</p></div></section>';
          }).join('') + '</div></article>';
      }).join('') +
      '<p class="note">다른 게임도 차례로 늘어납니다. 하고 싶은 게임이 있으면 포털 관리자에게 알려 주세요.</p></div>');
    bindShell();
    document.title = '미니게임 · 엔투소프트 통합 포털';
    var boxes = Array.prototype.slice.call(document.querySelectorAll('.g-top'));
    var bad = function (b, e) { b.innerHTML = setupMissing(e) ? '<p class="err">DB 준비가 필요해요. 관리자에게 알려 주세요.</p>' : '<p class="err">불러오지 못했어요.</p>'; };
    Array.prototype.forEach.call(document.querySelectorAll('.g-tlist'), function (b) {
      tapi.list(b.dataset.g).then(function (l) { b.innerHTML = teamsHtml(l, gameById(b.dataset.g), 3); }, function (e) { bad(b, e); });
    });
    Array.prototype.forEach.call(document.querySelectorAll('.g-twins'), function (b) {
      tapi.wins(b.dataset.g, 3).then(function (r) { b.innerHTML = winsHtml(r, { compact: true }); }, function (e) { bad(b, e); });
    });
    var sb1 = $('.g-stop'), sm = $('.g-smine');
    if (sb1) sapi.board(3).then(function (r) { sb1.innerHTML = boardHtml(r, { compact: true, game: sb1.dataset.g }); }, function (e) { bad(sb1, e); });
    if (sm) sapi.me().then(function (m) {
      sm.innerHTML = m.cleared ? '<p class="g-mypt"><b>' + m.total.toLocaleString('ko-KR') + '점</b><span>' + m.rank + '위 / ' + m.players + '명 · 주문 ' + m.scores.length + '개 완료</span></p>' : '<p class="g-empty">아직 기록이 없어요. 첫 주문부터 시작해 보세요.</p>';
    }, function (e) { bad(sm, e); });
    await Promise.all(boxes.map(async function (b) {
      try {
        var rows = await api.board(b.dataset.g, b.dataset.l, 3);
        b.innerHTML = boardHtml(rows, { compact: true, game: b.dataset.g });
      } catch (e) {
        b.innerHTML = setupMissing(e) ? '<p class="err">DB 준비가 필요해요. 관리자에게 알려 주세요.</p>' : '<p class="err">순위를 불러오지 못했어요.</p>';
      }
    }));
  }
  function art(id) {
    if (id === 'slitherlink') return '<svg viewBox="-0.3 -0.3 3.6 3.6"><path d="M0 0H2V1H3V3H1V2H0Z" fill="none" stroke="currentColor" stroke-width=".16" stroke-linejoin="round"/>' +
      [0, 1, 2, 3].map(function (r) { return [0, 1, 2, 3].map(function (c) { return '<circle cx="' + c + '" cy="' + r + '" r=".09"/>'; }).join(''); }).join('') +
      '<text x="1.5" y="1.5" font-size=".7" text-anchor="middle" dominant-baseline="central">2</text><text x=".5" y="2.5" font-size=".7" text-anchor="middle" dominant-baseline="central">3</text></svg>';
    if (id === 'gyeongdan') return '<svg viewBox="0 0 24 24"><path d="M12 1.5v21" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><circle cx="12" cy="6" r="3.6" fill="var(--red)"/><circle cx="12" cy="12.2" r="3.6"/><circle cx="12" cy="18.4" r="3.6" fill="#fff" stroke="currentColor" stroke-width="1.4"/></svg>';
    if (id === 'timing') return '<svg viewBox="0 0 24 24"><circle cx="12" cy="13.5" r="8" fill="none" stroke="currentColor" stroke-width="1.6"/>' +
      '<path d="M10 2.8h4M12 2.8v2.7M18.4 6.6l1.4-1.4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>' +
      '<path d="M12 13.5V8.6" stroke="var(--red)" stroke-width="1.8" stroke-linecap="round"/><circle cx="12" cy="13.5" r="1.3" fill="var(--red)"/></svg>';
    return '';
  }

  /* ───── 게임 모듈 불러오기 ───── */
  window.N2G = { register: function (id, def) { games[id] = def; if (loading[id]) loading[id].ok(def); } };
  function loadGame(g) {
    if (games[g.id]) return Promise.resolve(games[g.id]);
    if (loading[g.id]) return loading[g.id].p;
    var d = {}; d.p = new Promise(function (ok, no) { d.ok = ok; d.no = no; });
    loading[g.id] = d;
    var s = document.createElement('script'); s.src = g.src + '?v=2'; s.async = true;
    s.onerror = function () { delete loading[g.id]; d.no(new Error('게임 파일을 불러오지 못했어요.')); };
    document.head.appendChild(s);
    return d.p;
  }

  /* ───── 화면: 게임 ───── */
  async function viewGame(g, levelId) {
    var lv = levelOf(g, levelId), key = 'n2g:' + g.id + ':' + lv.id;
    app.innerHTML = shell('<div class="wrap g-play">' +
      '<div class="g-head"><a class="g-back" href="#/">← 미니게임</a><h1>' + esc(g.name) + '</h1>' +
        '<details class="g-rules"><summary>규칙 보기</summary><ul>' + g.rules.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul></details></div>' +
      '<nav class="g-levels" aria-label="난이도">' + g.levels.map(function (l) {
        return '<a href="#/' + esc(g.id) + '/' + esc(l.id) + '"' + (l.id === lv.id ? ' aria-current="page"' : '') + '>' + esc(l.name) + '<small>' + esc(l.note || '') + '</small></a>';
      }).join('') + '</nav>' +
      '<div class="g-grid"><section class="g-stage" aria-label="' + esc(g.name + ' ' + lv.name) + '">' +
        '<div class="g-bar"><span class="g-clock" id="g-clock" aria-live="off">0:00</span><span class="g-acts" id="g-acts" hidden>' +
          '<button class="btn btn-o btn-sm" type="button" id="g-reset">초기화</button><button class="btn-t btn-sm" type="button" id="g-new">새 문제</button></span></div>' +
        '<div class="g-board-wrap" id="g-area"></div></section>' +
      '<aside class="g-side"><h2>' + esc(lv.name) + ' 순위</h2><div id="g-rank"><p class="g-empty">불러오는 중…</p></div></aside></div>' +
      '</div>' +
      '<dialog class="g-dlg" id="g-done" aria-labelledby="g-done-t"><div class="g-dlg-b"><p class="g-dlg-k">완성!</p><h2 id="g-done-t">0:00.0</h2><p id="g-done-s"></p>' +
        '<div class="g-dlg-a"><button class="btn btn-p" type="button" id="g-next">다음 문제</button><button class="btn btn-o" type="button" id="g-close">닫기</button></div></div></dialog>');
    bindShell();
    document.title = g.name + ' · 미니게임 · 엔투소프트 통합 포털';

    var area = $('#g-area'), clock = $('#g-clock'), acts = $('#g-acts'), dlg = $('#g-done');
    var run = null, ctrl = null, t0 = 0, tick = 0, done = false, sending = false, alive = true;
    function stopClock() { clearInterval(tick); tick = 0; }
    function startClock(elapsed) {
      stopClock(); t0 = performance.now() - elapsed;
      var upd = function () { clock.textContent = fmt(performance.now() - t0); };
      upd(); tick = setInterval(upd, 250);
    }
    async function refreshBoard() {
      try { $('#g-rank').innerHTML = boardHtml(await api.board(g.id, lv.id, 20), { game: g.id }); }
      catch (e) { $('#g-rank').innerHTML = '<p class="err">' + (setupMissing(e) ? 'DB 준비가 필요해요. 관리자에게 알려 주세요.' : '순위를 불러오지 못했어요.') + '</p>'; }
    }
    function intro(msg) {
      if (ctrl) { ctrl.destroy(); ctrl = null; }
      run = null; done = false; acts.hidden = true; stopClock(); clock.textContent = '0:00';
      area.innerHTML = '<div class="g-intro"><p class="g-intro-k">' + esc(lv.name) + ' · ' + esc(lv.note || '') + '</p>' +
        '<p>' + (msg ? esc(msg) : '시작을 누르면 시간을 잽니다. 순위는 각자 가장 빠른 기록으로 정해집니다.') + '</p>' +
        '<button class="btn btn-p g-go" type="button" id="g-start">시작하기</button></div>';
      $('#g-start').addEventListener('click', start);
    }
    async function mount(p, saved) {
      var def = await loadGame(g);
      if (!alive) return;
      if (ctrl) ctrl.destroy();
      area.innerHTML = '';
      run = p.run; done = false;
      ctrl = def.mount(area, {
        puzzle: p.puzzle, saved: saved || null, level: lv.id,
        onChange: function (state) { if (!done) LS.set(key, { run: run, state: state }); },
        onSolved: solved
      });
      acts.hidden = false;
      startClock(Number(p.elapsed_ms) || 0);
    }
    var starting = false;
    async function start() {
      if (starting) return; starting = true;
      var b = $('#g-start'), nb = $('#g-new'); if (b) { b.disabled = true; b.textContent = '문제를 고르는 중…'; } nb.disabled = true;
      try { var p = await api.start(g.id, lv.id); LS.set(key, { run: p.run, state: null }); await mount(p, null); }
      catch (e) { if (b) { b.disabled = false; b.textContent = '시작하기'; } toast(setupMissing(e) ? 'DB 준비가 필요해요. 관리자에게 알려 주세요.' : e.message); }
      finally { starting = false; nb.disabled = false; }
    }
    async function solved(answer) {
      if (done || sending || !run) return;
      sending = true;
      try {
        var r = await api.finish(run, answer);
        if (!r || !r.ok) { toast('정답이 아니에요. 다시 살펴보세요.'); return; }
        done = true; stopClock(); clock.textContent = fmt(r.ms, true); LS.del(key);
        if (ctrl) ctrl.lock();
        acts.hidden = true;
        $('#g-done-t').textContent = fmt(r.ms, true);
        $('#g-done-s').innerHTML = (r.new_best ? '<b>내 최고 기록이에요!</b> ' : '내 최고 기록 ' + fmt(r.best, true) + ' · ') +
          '<b>' + lv.name + '</b> 순위 <b>' + r.rank + '위</b> / ' + r.players + '명';
        if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', '');
        refreshBoard();
      } catch (e) { toast(e.message); }
      finally { sending = false; }
    }
    $('#g-reset').addEventListener('click', function () { if (ctrl && !done && confirm('그린 선을 모두 지울까요? 시간은 계속 흘러요.')) ctrl.reset(); });
    $('#g-new').addEventListener('click', function () { if (!done && run && !confirm('지금 문제를 그만두고 새 문제를 시작할까요? 지금 판은 기록되지 않아요.')) return; start(); });
    $('#g-next').addEventListener('click', function () { dlg.close(); start(); });
    $('#g-close').addEventListener('click', function () { dlg.close(); intro('다른 문제에 도전하려면 시작을 누르세요.'); });
    view = { destroy: function () { alive = false; stopClock(); if (ctrl) ctrl.destroy(); } };

    refreshBoard();
    // 하던 판이 있으면 이어서(시간은 처음 시작한 때부터 계속)
    var saved = LS.get(key);
    if (saved && saved.run) {
      try { var p = await api.resume(saved.run); if (p && alive) { await mount(p, saved.state); toast('하던 문제를 이어서 해요.'); return; } } catch (e) { /* 새로 시작 */ }
      LS.del(key);
    }
    if (alive) intro();
  }

  /* ───── 화면: 단계 게임 ───── */
  async function viewStage(g) {
    app.innerHTML = shell('<div class="wrap g-play gd-play"><div class="g-head"><a class="g-back" href="#/">← 미니게임</a><h1>' + esc(g.name) + '</h1>' + rulesHtml(g) + '</div>' +
      '<div class="g-grid"><section class="g-stage" aria-label="' + esc(g.name) + '"><div id="g-area"><p class="g-empty">불러오는 중…</p></div></section>' +
      '<aside class="g-side"><h2>총점 순위</h2><div id="g-rank"><p class="g-empty">불러오는 중…</p></div></aside></div></div>');
    bindShell();
    document.title = g.name + ' · 미니게임 · 엔투소프트 통합 포털';
    var alive = true, ctrl = null, area = $('#g-area'), rank = $('#g-rank');
    view = { destroy: function () { alive = false; if (ctrl) ctrl.destroy(); } };
    function board() {
      return sapi.board(20).then(function (r) { if (alive) rank.innerHTML = boardHtml(r, { game: g.id, unit: '주문' }); }, function (e) { if (alive) rank.innerHTML = '<p class="err">' + (setupMissing(e) ? 'DB 준비가 필요해요. 관리자에게 알려 주세요.' : '순위를 불러오지 못했어요.') + '</p>'; });
    }
    board();
    try {
      var got = await Promise.all([loadGame(g), sapi.me()]);
      if (!alive) return;
      area.innerHTML = '';
      ctrl = got[0].mount(area, { user: me.email, me: got[1], finish: async function (stage, log) {
        var r; try { r = await sapi.finish(stage, log); } catch (e) { if (e.code !== 'P0001') { var x = new Error('점수를 저장하지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요.'); x.code = e.code; throw x; } throw e; }
        board(); return r;
      } });
    } catch (e) { if (alive) area.innerHTML = '<p class="err">' + esc(setupMissing(e) ? 'DB 준비가 필요해요. 관리자에게 알려 주세요.' : e.message) + '</p>'; }
  }

  /* ───── 화면: 팀 게임 — 팀 만들기·참가 ───── */
  function rulesHtml(g) {
    return '<details class="g-rules"><summary>규칙 보기</summary><ul>' + g.rules.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul></details>';
  }
  async function viewTeamHome(g) {
    app.innerHTML = shell('<div class="wrap g-play">' +
      '<div class="g-head"><a class="g-back" href="#/">← 미니게임</a><h1>' + esc(g.name) + '</h1>' + rulesHtml(g) + '</div>' +
      '<div class="g-grid"><section>' +
        '<div class="g-tjoin">' +
          '<form class="g-tbox" id="t-make" novalidate><h2>팀 만들기</h2><label class="sr" for="t-name">팀 이름</label>' +
            '<div class="row-in"><input class="in" id="t-name" maxlength="30" autocomplete="off" placeholder="팀 이름(비우면 ' + esc(me.name) + '님의 팀)"><button class="btn btn-p" type="submit">만들기</button></div>' +
            '<p class="hint">만든 사람이 팀장이 되어 시작을 누릅니다.</p></form>' +
          '<form class="g-tbox" id="t-join" novalidate><h2>코드로 들어가기</h2><label class="sr" for="t-code">팀 코드 네 글자</label>' +
            '<div class="row-in"><input class="in g-code-in" id="t-code" maxlength="4" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="예: K7QM"><button class="btn btn-dark" type="submit">들어가기</button></div>' +
            '<p class="hint" id="t-code-h">팀장에게 받은 코드나 초대 링크로 들어갑니다.</p></form>' +
        '</div>' +
        '<h2 class="g-sec">지금 열린 팀</h2><div id="t-list"><p class="g-empty">불러오는 중…</p></div>' +
      '</section>' +
      '<aside class="g-side"><h2>우승 순위</h2><div id="t-wins"><p class="g-empty">불러오는 중…</p></div><p class="hint g-side-n">2명 이상 함께 한 판만 셉니다.</p></aside></div></div>');
    bindShell();
    document.title = g.name + ' · 미니게임 · 엔투소프트 통합 포털';
    var alive = true, timer = 0;
    async function refresh() {
      try { var l = await tapi.list(g.id); if (alive) $('#t-list').innerHTML = teamsHtml(l, g); }
      catch (e) { if (alive) $('#t-list').innerHTML = '<p class="err">' + (setupMissing(e) ? 'DB 준비가 필요해요. 관리자에게 알려 주세요.' : '팀 목록을 불러오지 못했어요.') + '</p>'; }
      if (alive) timer = setTimeout(refresh, 5000);
    }
    tapi.wins(g.id, 20).then(function (r) { if (alive) $('#t-wins').innerHTML = winsHtml(r); }, function () { if (alive) $('#t-wins').innerHTML = '<p class="err">불러오지 못했어요.</p>'; });
    $('#t-make').addEventListener('submit', async function (e) {
      e.preventDefault(); var b = this.querySelector('button'); b.disabled = true;
      try { var r = await tapi.create(g.id, $('#t-name').value.trim()); location.hash = '#/' + g.id + '/' + r.code; }
      catch (er) { toast(er.message); b.disabled = false; }
    });
    var ci = $('#t-code');
    ci.addEventListener('input', function () { ci.value = ci.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); ci.removeAttribute('aria-invalid'); $('#t-code-h').className = 'hint'; $('#t-code-h').textContent = '팀장에게 받은 코드나 초대 링크로 들어갑니다.'; });
    $('#t-join').addEventListener('submit', function (e) {
      e.preventDefault();
      if (ci.value.length !== 4) { ci.setAttribute('aria-invalid', 'true'); $('#t-code-h').className = 'err'; $('#t-code-h').textContent = '코드는 네 글자예요.'; ci.focus(); return; }
      location.hash = '#/' + g.id + '/' + ci.value;
    });
    view = { destroy: function () { alive = false; clearTimeout(timer); } };
    refresh();
  }

  /* ───── 화면: 팀 게임 — 팀 화면 ───── */
  async function viewTeamRoom(g, code) {
    app.innerHTML = shell('<div class="wrap g-play g-room">' +
      '<div class="g-head"><a class="g-back" href="#/' + esc(g.id) + '">← ' + esc(g.name) + '</a><h1 id="t-title">' + esc(code) + ' 팀</h1>' + rulesHtml(g) + '</div>' +
      '<div class="g-grid"><section class="g-stage" aria-label="' + esc(g.name) + '"><p class="g-net" id="t-net" role="status" hidden>연결이 불안정해요. 다시 연결하는 중…</p><div id="t-stage"><p class="g-empty">팀에 들어가는 중…</p></div></section>' +
      '<aside class="g-side g-tside">' +
        '<div class="g-invite"><span class="lbl">팀 코드</span><b class="g-code" id="t-code">' + esc(code) + '</b>' +
          '<span class="g-inv-a"><button class="btn btn-o btn-sm" type="button" id="t-copy">초대 링크 복사</button><button class="btn-t btn-sm" type="button" id="t-leave">팀 나가기</button></span></div>' +
        '<h2>멤버 <span class="n" id="t-cnt"></span></h2><ul class="g-mem" id="t-mem"></ul>' +
        '<h2 class="g-side-h2">우승 순위</h2><div id="t-wins"><p class="g-empty">불러오는 중…</p></div>' +
      '</aside></div></div>');
    bindShell();
    document.title = code + ' 팀 · ' + g.name + ' · 엔투소프트 통합 포털';
    var alive = true, busy = false, timer = 0, fastMode = false, samples = [], offset = 0, ctrl = null, winsKey = '', fails = 0;
    var stage = $('#t-stage');
    function gone(msg) {
      alive = false; clearTimeout(timer); if (ctrl) { ctrl.destroy(); ctrl = null; }
      stage.innerHTML = '<div class="g-intro"><p class="g-intro-k">팀 화면을 열 수 없어요</p><p>' + esc(msg) + '</p>' +
        '<p><a class="btn btn-o" href="#/' + esc(g.id) + '">팀 목록으로</a></p></div>';
    }
    function loadWins() { tapi.wins(g.id, 10).then(function (r) { if (alive) $('#t-wins').innerHTML = winsHtml(r, { compact: true }); }, function () {}); }
    function paint(s) {
      $('#t-title').textContent = s.team.name;
      document.title = s.team.name + ' · ' + g.name + ' · 엔투소프트 통합 포털';
      var on = s.members.filter(function (m) { return m.online; }).length;
      $('#t-cnt').textContent = s.members.length + '명 · 접속 ' + on + '명';
      $('#t-mem').innerHTML = s.members.map(function (m) {
        return '<li class="' + (m.online ? 'on' : 'off') + '"><i aria-hidden="true"></i><span class="mn"><b>' + esc(m.name) + '</b>' +
          (m.host ? '<em class="hst">팀장</em>' : '') + (m.me ? '<em>나</em>' : '') + '</span><small>' + esc(m.dept || '') + (m.online ? '' : ' · 자리 비움') + '</small></li>';
      }).join('');
      var k = s.match ? s.match.id + ':' + s.match.finished : '-';
      if (k !== winsKey) { winsKey = k; loadWins(); }
    }
    function schedule() { clearTimeout(timer); if (alive) timer = setTimeout(poll, document.hidden ? 5000 : fastMode ? 700 : 1200); }
    async function poll() {
      if (!alive || busy) return;
      busy = true; var t0 = Date.now();
      try {
        var s = await tapi.state(code), t1 = Date.now();
        // 서버 시계와의 차이: 왕복이 가장 짧았던 응답으로 어림(최근 12번 중)
        samples.push({ rtt: t1 - t0, off: s.server_now - (t0 + t1) / 2 }); if (samples.length > 12) samples.shift();
        offset = samples.reduce(function (a, b) { return b.rtt < a.rtt ? b : a; }).off;
        fails = 0; $('#t-net').hidden = true;
        if (!alive) return;
        paint(s);
        if (ctrl) ctrl.update(s);
      } catch (e) {
        if (/멤버가 아니|찾지 못했/.test(e.message)) return gone(e.message);
        if (++fails >= 2) $('#t-net').hidden = false;
      } finally { busy = false; schedule(); }
    }
    function onVis() { if (!document.hidden && alive) { clearTimeout(timer); poll(); } }
    document.addEventListener('visibilitychange', onVis);
    view = { destroy: function () { alive = false; clearTimeout(timer); document.removeEventListener('visibilitychange', onVis); if (ctrl) ctrl.destroy(); } };

    $('#t-copy').addEventListener('click', async function () {
      var url = location.href.split('#')[0] + '#/' + g.id + '/' + code;
      try { await navigator.clipboard.writeText(url); toast('초대 링크를 복사했어요. 메신저에 붙여 넣어 보내세요.'); }
      catch (e) { window.prompt('아래 링크를 복사해 보내세요.', url); }
    });
    $('#t-leave').addEventListener('click', async function () {
      if (!confirm('팀에서 나갈까요? 진행 중인 판이 있으면 기록 없이 빠져요.')) return;
      try { await tapi.leave(code); } catch (e) {}
      location.hash = '#/' + g.id;
    });

    try { await tapi.join(code); }   // 초대 링크로 온 사람은 바로 팀에 들어감(이미 멤버면 그대로)
    catch (e) { return gone(setupMissing(e) ? 'DB 준비가 필요해요. 관리자에게 알려 주세요.' : e.message); }
    var def;
    try { def = await loadGame(g); } catch (e) { return gone(e.message); }
    if (!alive) return;
    stage.innerHTML = '';
    ctrl = def.mount(stage, {
      code: code, toast: toast, esc: esc,
      serverNow: function () { return Date.now() + offset; },
      call: function (fn, args) { var a = { p_code: code }; for (var k in args || {}) a[k] = args[k]; return rpc(fn, a); },
      fast: function (on) { if (fastMode !== !!on) { fastMode = !!on; schedule(); } },
      refresh: function () { clearTimeout(timer); poll(); }
    });
    poll();
  }

  // 계정 메뉴 밖을 누르거나 Esc를 누르면 닫음(한 번만 연결)
  function closeMenu() { var mn = $('#g-menu'), av = $('#g-av'); if (mn && !mn.hidden) { mn.hidden = true; if (av) av.setAttribute('aria-expanded', 'false'); } }
  document.addEventListener('click', function (e) { var mn = $('#g-menu'); if (mn && !mn.contains(e.target)) closeMenu(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeMenu(); });

  /* ───── 길 찾기 ───── */
  function route() {
    if (view) { view.destroy(); view = null; }
    var m = /^#\/([a-z0-9-]+)(?:\/([A-Za-z0-9-]+))?/.exec(location.hash || '');
    var g = m && gameById(m[1]);
    window.scrollTo(0, 0);
    if (g && g.kind === 'team') return m[2] ? viewTeamRoom(g, m[2].toUpperCase()) : viewTeamHome(g);
    if (g && g.kind === 'stage') return viewStage(g);
    if (g) return viewGame(g, m[2]);
    return viewHub();
  }

  /* ───── 시작 ───── */
  function toLogin() {
    var last = 0; try { last = Number(sessionStorage.getItem(SSO_KEY)) || 0; } catch (e) {}
    if (Date.now() - last < 30000) return fatal('로그인을 확인하지 못했어요', '포털에서 다시 로그인해 보세요.', ['통합 포털로', '../']);
    try { sessionStorage.setItem(SSO_KEY, String(Date.now())); } catch (e) {}
    location.replace('../?next=' + encodeURIComponent(location.href));
  }
  async function boot() {
    if (!window.supabase || !C.SUPABASE_URL || !C.SUPABASE_KEY) return fatal('설정을 읽지 못했어요', '포털 설정(config.js)을 읽지 못했어요. 포털 관리자에게 알려 주세요.');
    sb = window.supabase.createClient(C.SUPABASE_URL, C.SUPABASE_KEY, { auth: { storage: authStorage, persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } });
    var sess = null; try { sess = (await sb.auth.getSession()).data.session; } catch (e) {}
    if (!sess) return toLogin();
    try {
      me = await rpc('game_me'); try { sessionStorage.removeItem(SSO_KEY); } catch (e) {}
      // DB에서 꺼 둔 게임(game_defs.active = false)은 목록에서 숨김
      if (me && Array.isArray(me.games)) CATALOG = CATALOG.filter(function (c) { return me.games.indexOf(c.id) >= 0; });
    }
    catch (e) {
      if (setupMissing(e)) return fatal('준비 중이에요', '미니게임 DB 설정이 아직 없어요. 포털 관리자에게 알려 주세요.', ['통합 포털로', '../']);
      if (e.code !== 'P0001' && (e.status === 401 || /^PGRST30/.test(e.code || '') || /JWT/i.test(e.message))) return toLogin();
      return fatal('들어갈 수 없어요', e.message, ['통합 포털로', '../']);
    }
    window.addEventListener('hashchange', route);
    route();
  }
  boot();
})();
