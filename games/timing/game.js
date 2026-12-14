/* N초 맞추기 (팀 게임)
   팀 화면의 틀과 상태 조회는 core.js가 맡고, 이 파일은 가운데 무대만 그립니다.
   mount(칸, ctx) → { update(상태), destroy() }
   - 시작 시각은 서버가 정하고(팀장이 누른 4초 뒤), 각자 기기에서 그 순간부터 누른 순간까지를 잽니다.
     그래서 인터넷이 느린 사람도 기록이 불리하지 않습니다. 서버는 서버 시계와 크게 다른 기록은 받지 않습니다.
   - 시작 뒤 1초만 시계가 보이고, 그다음은 '?.??'로 가려집니다. */
(function () {
  'use strict';
  function sec(ms) { return (Math.round(ms / 10) / 100).toFixed(2); }          // 6425 → "6.43"
  function tgt(ms) { return (ms / 1000).toFixed(1); }                          // 6400 → "6.4"
  function gapOf(value, target) {                                              // 누른 시간 - 목표(1/100초 단위)
    var d = Math.round(value / 10) - target / 10;
    return d === 0 ? '정확!' : (d > 0 ? '+' : '−') + (Math.abs(d) / 100).toFixed(2);
  }
  var SHOW_MS = 1000;   // 시계가 보이는 시간

  N2G.register('timing', {
    team: true,
    mount: function (el, ctx) {
      var esc = ctx.esc, st = null, raf = 0, key = '', perf = {}, local = {}, alive = true, starting = false;
      el.innerHTML = '<div class="tm" id="tm"></div><p class="sr" aria-live="assertive" id="tm-say"></p>';
      var box = el.querySelector('#tm'), say = el.querySelector('#tm-say');

      function match() { return st && st.match; }
      function cur() { var m = match(); return m && m.rounds.length ? m.rounds[m.rounds.length - 1] : null; }
      function mine(r) { if (!r) return null; for (var i = 0; i < r.entries.length; i++) if (r.entries[i].me) return r.entries[i]; return null; }
      function rk(m, r) { return m.id + ':' + r.no; }
      function announce(t) { say.textContent = ''; setTimeout(function () { say.textContent = t; }, 30); }

      /* 지금 무엇을 보여 줄지 */
      function phase() {
        var m = match();
        if (!st) return { k: 'load' };
        if (!m) return { k: 'idle:' + st.team.host_me, t: 'idle' };
        if (m.finished) return { k: 'final:' + m.id + ':' + st.team.host_me, t: 'final' };
        var r = cur(), e = mine(r), ps = perf[rk(m, r)], now = performance.now();
        if (ps == null) return { k: 'load' };
        var base = m.id + ':' + r.no + ':';
        if (r.no > 1 && ps - now > 3000) return { k: 'gap:' + base, t: 'gap', r: r, ps: ps };
        if (!e) return { k: 'watch:' + base, t: 'watch', r: r, ps: ps };
        if (ps - now > 0) return { k: 'count:' + base, t: 'count', r: r, ps: ps };
        if (local[rk(m, r)] || e.pressed) return { k: 'wait:' + base, t: 'wait', r: r, ps: ps, e: e };
        if (now > ps + r.target_ms + 5000) return { k: 'late:' + base, t: 'late', r: r, ps: ps };
        return { k: 'run:' + base, t: 'run', r: r, ps: ps };
      }

      /* 그리기 */
      function label(no) { return no === 1 ? '1라운드' : no + '라운드'; }
      function resultHtml(r, title) {
        var rows = r.entries.map(function (x) {
          var v = x.value == null ? '<span class="tm-v">—</span>' : '<span class="tm-v">' + sec(x.value) + '<small>초</small></span>';
          var d = x.value == null ? '<span class="tm-d">안 누름</span>' : '<span class="tm-d' + (x.score === 0 ? ' hit' : '') + '">' + gapOf(x.value, r.target_ms) + '</span>';
          return '<li class="' + (x.me ? 'me' : '') + (x.rank === 1 ? ' win' : '') + '"><span class="tm-rk">' + (x.rank || '') + '</span>' +
            '<span class="tm-nm">' + esc(x.name) + (x.me ? ' <em>나</em>' : '') + '</span>' + v + d + '</li>';
        }).join('');
        return '<section class="tm-res"><h3>' + esc(title || label(r.no) + ' 결과') + ' <span>목표 ' + tgt(r.target_ms) + '초</span></h3><ol>' + rows + '</ol></section>';
      }
      function tieInfo(r) {   // 끝난 라운드 r 다음에 왜 라운드가 또 있는지
        var ranked = r.entries.filter(function (x) { return x.rank != null; });
        if (!ranked.length) return '아무도 누르지 않았어요. 다시 해요.';
        var top = ranked.filter(function (x) { return x.rank === 1; });
        return '공동 1위 ' + top.length + '명! 동률인 사람끼리 바로 결승을 해요.';
      }
      function pressedCount(r) { var n = 0; r.entries.forEach(function (x) { if (x.pressed) n++; }); return n; }
      function whoList(r) {
        return '<ul class="tm-who">' + r.entries.map(function (x) {
          return '<li class="' + (x.pressed ? 'did' : '') + '">' + esc(x.name) + (x.me ? ' <em>나</em>' : '') + '<span>' + (x.pressed ? '누름' : '…') + '</span></li>';
        }).join('') + '</ul>';
      }
      function render(p) {
        var m = match(), html = '';
        if (p.k === 'load') html = '<p class="g-empty tm-load">불러오는 중…</p>';
        else if (p.t === 'idle') {
          html = '<div class="tm-mid"><p class="tm-k">맞출 시간은 시작할 때 정해져요 (3.0~10.0초)</p><h2 class="tm-h">정확히 N초에 누르세요</h2>' +
            (st.team.host_me
              ? '<button class="btn btn-p g-go" type="button" id="tm-start">시작하기</button><p class="hint" id="tm-on"></p>'
              : '<p class="tm-p">팀장 <b>' + esc(st.team.host_name || '') + '</b>님이 시작하면 4초 뒤 모두 함께 시작해요.</p><p class="hint">이 화면을 열어 두고 기다려 주세요.</p>') + '</div>';
        } else if (p.t === 'final') {
          var w = m.winners || [];
          html = '<div class="tm-mid tm-final">' +
            (w.length === 0 ? '<p class="tm-k">이번 판</p><h2 class="tm-h">우승자가 없어요</h2><p class="tm-p">아무도 시간 안에 누르지 않았어요.</p>'
              : '<p class="tm-k">' + (w.length > 1 ? '공동 우승' : '우승') + '</p><h2 class="tm-win">' + w.map(esc).join(', ') + '</h2>' +
                (m.winner_me ? '<p class="tm-p"><b>축하해요! 내가 우승했어요.</b></p>' : '')) +
            (st.team.host_me ? '<button class="btn btn-p g-go" type="button" id="tm-start">한 판 더</button>'
              : '<p class="hint">팀장 ' + esc(st.team.host_name || '') + '님이 다음 판을 시작하면 바로 참가돼요.</p>') + '</div>' +
            m.rounds.slice().reverse().map(function (r) { return resultHtml(r); }).join('');
        } else if (p.t === 'gap') {
          var prev = m.rounds[p.r.no - 2], inNext = !!mine(p.r);
          html = '<div class="tm-mid tm-gap"><p class="tm-k">' + esc(tieInfo(prev)) + '</p><h2 class="tm-h"><span id="tm-gn">7</span>초 뒤 ' + label(p.r.no) + '</h2>' +
            '<p class="tm-p">' + (inNext ? '<b>나도 나가요.</b> 준비하세요!' : p.r.entries.map(function (x) { return esc(x.name); }).join(', ') + '님이 겨뤄요.') + '</p></div>' + resultHtml(prev);
        } else if (p.t === 'count') {
          html = '<div class="tm-mid tm-count"><p class="tm-k">' + label(p.r.no) + ' · 목표</p><p class="tm-target">' + tgt(p.r.target_ms) + '<small>초</small></p>' +
            '<p class="tm-n" id="tm-n" aria-hidden="true">3</p><p class="hint">시작 뒤 1초만 시계가 보여요</p></div>';
        } else if (p.t === 'run') {
          html = '<div class="tm-mid tm-run"><p class="tm-k">목표 <b>' + tgt(p.r.target_ms) + '초</b></p><p class="tm-clock" id="tm-clock" aria-hidden="true">0.00</p>' +
            '<button class="tm-btn" type="button" id="tm-btn">지금!</button><p class="hint">버튼을 누르거나 스페이스 키</p></div>';
        } else if (p.t === 'wait' || p.t === 'late') {
          var me = p.e, lp = local[rk(m, p.r)], v = lp ? lp.ms : me && me.value;
          html = '<div class="tm-mid tm-wait"><p class="tm-k">목표 ' + tgt(p.r.target_ms) + '초</p>' +
            (p.t === 'late' ? '<h2 class="tm-h">시간 초과</h2><p class="tm-p">이번 라운드는 기록이 없어요.</p>'
              : lp && lp.err ? '<h2 class="tm-h">기록하지 못했어요</h2><p class="tm-p err">' + esc(lp.err) + '</p>'
              : '<p class="tm-mine">' + (v != null ? sec(v) : '?.??') + '<small>초</small></p><p class="tm-gapv">' + (v != null ? gapOf(v, p.r.target_ms) : '') + '</p>') +
            '<p class="hint" id="tm-cnt"></p></div><div id="tm-wl"></div>';
        } else if (p.t === 'watch') {
          html = '<div class="tm-mid tm-watch"><p class="tm-k">' + (p.r.no === 1 ? '진행 중인 판' : label(p.r.no) + ' 진행 중') + ' · 목표 ' + tgt(p.r.target_ms) + '초</p>' +
            '<h2 class="tm-h" id="tm-ws">지켜보는 중</h2><p class="tm-p">' + (p.r.no === 1 ? '이번 판이 끝나면 다음 판부터 함께해요.' : '동률이 된 사람끼리 겨루고 있어요.') + '</p></div><div id="tm-wl"></div>';
        }
        box.innerHTML = html;
        var sb = box.querySelector('#tm-start'); if (sb) sb.addEventListener('click', start);
        var bt = box.querySelector('#tm-btn');
        if (bt) bt.addEventListener('pointerdown', function (ev) { ev.preventDefault(); press(ev); });   // 스페이스 키는 화면 어디서나 됨
        if (p.t === 'count') announce(label(p.r.no) + ', 목표 ' + tgt(p.r.target_ms) + '초');
        else if (p.t === 'run') { announce('시작!'); try { if (navigator.vibrate) navigator.vibrate(40); } catch (e) {} }
        else if (p.t === 'final') announce(m.winners && m.winners.length ? '우승 ' + m.winners.join(', ') : '우승자가 없어요');
        else if (p.t === 'gap') announce(tieInfo(m.rounds[p.r.no - 2]));
        refresh(p);
      }
      // 상태가 바뀔 때마다 고칠 부분(다시 그리지 않음)
      function refresh(p) {
        if (!p.t) return;
        if (p.t === 'idle') { var on = box.querySelector('#tm-on'); if (on) { var n = st.members.filter(function (x) { return x.online; }).length; on.textContent = n > 1 ? '지금 이 화면을 보고 있는 ' + n + '명이 함께 시작해요.' : '혼자서도 연습할 수 있어요. 혼자 한 판은 우승 순위에 들어가지 않아요.'; } }
        if (p.t === 'wait' || p.t === 'late' || p.t === 'watch') {
          var c = box.querySelector('#tm-cnt'), r = p.r;
          if (c) c.textContent = '다른 사람을 기다리는 중 · ' + pressedCount(r) + '/' + r.entries.length + '명 눌렀어요';
          var wl = box.querySelector('#tm-wl'); if (wl) wl.innerHTML = whoList(r);
        }
      }
      // 매 프레임: 숫자만 바꿈
      function frame() {
        if (!alive) return;
        var p = phase();
        if (p.k !== key) { key = p.k; render(p); }
        var now = performance.now();
        if (p.t === 'count') { var n = Math.ceil((p.ps - now) / 1000), ne = box.querySelector('#tm-n'); if (ne) { var t = n > 3 ? '준비' : String(Math.max(1, n)); if (ne.textContent !== t) ne.textContent = t; } }
        else if (p.t === 'run') {
          var c = box.querySelector('#tm-clock'), el2 = now - p.ps;
          if (c) { if (el2 < SHOW_MS) c.textContent = sec(el2); else if (!c.classList.contains('hid')) { c.textContent = '?.??'; c.classList.add('hid'); } }
        } else if (p.t === 'gap') { var g = box.querySelector('#tm-gn'); if (g) g.textContent = String(Math.max(1, Math.ceil((p.ps - now - 3000) / 1000))); }
        else if (p.t === 'watch') {
          var ws = box.querySelector('#tm-ws');
          if (ws) { var d = p.ps - now; ws.textContent = d > 0 ? Math.ceil(d / 1000) + '초 뒤 시작' : '진행 중'; }
        }
        raf = requestAnimationFrame(frame);
      }

      /* 동작 */
      async function start() {
        if (starting) return; starting = true;
        var b = box.querySelector('#tm-start'); if (b) { b.disabled = true; b.textContent = '시작하는 중…'; }
        try { await ctx.call('timing_start'); ctx.refresh(); }
        catch (e) { ctx.toast(e.message); if (b) { b.disabled = false; b.textContent = match() ? '한 판 더' : '시작하기'; } }
        finally { starting = false; }
      }
      function press(ev) {
        var m = match(), r = cur(); if (!m || !r) return;
        var k = rk(m, r), ps = perf[k];
        if (local[k] || ps == null) return;
        var t = performance.now();
        // 입력이 일어난 시각(이벤트 시각)이 있으면 그것을 씀: 화면이 바빠도 정확
        if (ev && typeof ev.timeStamp === 'number' && ev.timeStamp > 0 && Math.abs(t - ev.timeStamp) < 500) t = ev.timeStamp;
        var ms = Math.round(t - ps);
        if (ms < 0 || ms > r.target_ms + 5000) return;
        local[k] = { ms: ms };
        key = ''; // 바로 '기다리는 중'으로
        ctx.fast(true);
        ctx.call('timing_press', { p_ms: ms }).then(function () { ctx.refresh(); }, function (e) { local[k].err = e.message; key = ''; ctx.toast(e.message); ctx.refresh(); });
      }
      function onKey(e) {
        if (!alive || e.repeat || (e.code !== 'Space' && e.key !== ' ' && e.key !== 'Enter')) return;
        var p = phase();
        if (p.t === 'run') { e.preventDefault(); press(e); }
        else if (p.t === 'count' && e.code === 'Space') e.preventDefault();   // 시작 전 스페이스로 화면이 내려가지 않게
      }
      document.addEventListener('keydown', onKey);
      raf = requestAnimationFrame(frame);

      return {
        update: function (s) {
          st = s;
          var m = match(), r = cur();
          if (m && r && !m.finished) {
            // 시작 시각을 이 기기의 시계로 옮김. 시작 0.6초 전까지는 더 정확한 값으로 고치고, 그 뒤로는 고정
            var k = rk(m, r), p = performance.now() + (r.start_at - ctx.serverNow());
            if (perf[k] == null || perf[k] - performance.now() > 600) perf[k] = p;
          }
          ctx.fast(!!(m && !m.finished));
          var ph = phase();
          if (ph.k === key) refresh(ph);
        },
        destroy: function () { alive = false; cancelAnimationFrame(raf); document.removeEventListener('keydown', onKey); }
      };
    }
  });
})();
