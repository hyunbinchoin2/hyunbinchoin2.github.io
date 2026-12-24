/* 엔투별장예약 (/villa/)
   - 포털 로그인을 그대로 씁니다. 직원은 예약하기·내 예약, 포털 관리자는 관리까지(admin.js).
   - 데이터는 DB 함수(villa_*)로만 읽고 씁니다. 겹침·일수·취소 기한은 DB가 다시 확인합니다.
   - 안내 메일은 DB에 쌓이고 서버 함수 villa-mail이 보냅니다. */
(function () {
  'use strict';
  var C = window.PORTAL_CONFIG || {}, app = document.getElementById('app');
  var LOGO = '../assets/n2soft-logo.png', SSO_KEY = 'n2villa:sso-at';
  var ROLE = { admin: '관리자', maker: '서비스 담당자', member: '일반 직원' };
  var authStorage = {
    getItem: function (k) { try { var v = sessionStorage.getItem(k); return v !== null ? v : localStorage.getItem(k); } catch (e) { return null; } },
    setItem: function (k, v) { try { if (localStorage.getItem('n2portal:keep') === '1') { localStorage.setItem(k, v); sessionStorage.removeItem(k); } else { sessionStorage.setItem(k, v); localStorage.removeItem(k); } } catch (e) {} },
    removeItem: function (k) { try { localStorage.removeItem(k); sessionStorage.removeItem(k); } catch (e) {} }
  };
  var sb = null, V = window.VILLA = { home: null, acts: {}, dirty: false };

  /* ───── 도구 ───── */
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function $(s, el) { return (el || document).querySelector(s); }
  function $$(s, el) { return Array.prototype.slice.call((el || document).querySelectorAll(s)); }
  var WEEK = ['일', '월', '화', '수', '목', '금', '토'];
  // 날짜는 'YYYY-MM-DD' 글자로만 다룹니다(보는 사람의 시간대와 상관없게)
  function D(s) { return new Date(s + 'T00:00:00Z'); }
  function iso(d) { return d.toISOString().slice(0, 10); }
  function add(s, n) { var d = D(s); d.setUTCDate(d.getUTCDate() + n); return iso(d); }
  function diff(a, b) { return Math.round((D(b) - D(a)) / 864e5); }
  function monthOf(s) { return s.slice(0, 7); }
  function addMonth(m, n) { var y = +m.slice(0, 4), k = +m.slice(5, 7) - 1 + n; return iso(new Date(Date.UTC(y, k, 1))).slice(0, 7); }
  function monthEnd(m) { return add(addMonth(m, 1) + '-01', -1); }
  function md(s) { var d = D(s); return (d.getUTCMonth() + 1) + '월 ' + d.getUTCDate() + '일'; }
  function mdw(s) { return md(s) + '(' + WEEK[D(s).getUTCDay()] + ')'; }
  function ymdw(s) { return s.slice(0, 4) + '년 ' + mdw(s); }
  // 공휴일 이름(DB). short는 좁은 달력 칸용
  function holi(d) { return (V.home && V.home.holidays || {})[d] || ''; }
  function holiShort(d) { var n = holi(d); return /^대체/.test(n) ? '대체휴일' : /연휴$/.test(n) ? '연휴' : /선거일$/.test(n) ? '선거일' : n === '부처님오신날' ? '부처님' : n === '추석·개천절' ? '추석' : n; }
  // 휴일 밤: 다음 날이 쉬는 날(금·토요일 밤, 공휴일 전날 밤). DB의 villa_is_h와 같은 규칙
  function isH(d) { var w = D(d).getUTCDay(); return w === 5 || w === 6 || !!holi(add(d, 1)); }
  function split(n, h) { return h ? (n - h ? '평일 ' + (n - h) + '박 + ' : '') + '휴일 ' + h + '박' : '평일 ' + n + '박'; }
  function leftBox(cls) {
    var one = function (l, q) { return '<span>' + l + ' <b>' + Math.max(0, q.total - q.used) + '박</b> <small>' + q.total + '박 중 ' + q.used + '박 씀</small></span>'; };
    return '<div class="v-left' + (cls || '') + '">' + V.home.quota.map(function (q) { return '<div><strong>' + q.year + '년 남은 일수</strong>' + one('평일', q.wd) + one('휴일', q.hd) + '</div>'; }).join('') + '<p>금·토요일 밤과 공휴일 전날 밤은 휴일이에요.</p></div>';
  }
  function shrink(bmp, max, q) {
    var k = Math.min(1, max / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
    var x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.imageSmoothingQuality = 'high'; x.drawImage(bmp, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', q);
  }
  // 사진을 줄여 {image, thumb}로. max: 긴 변, cap: 글자 수 한도
  async function toPhoto(file, max, cap, tmax) {
    var bmp; try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch (e) { throw new Error('열 수 없는 사진이에요. JPG나 PNG로 바꿔 주세요'); }
    var full, q = .84; do { full = shrink(bmp, max, q); q -= .12; } while (full.length > cap && q > .2);
    return { image: full, thumb: shrink(bmp, tmax, .76) };
  }
  function text(s) { return esc(s).replace(/https?:\/\/[^\s<]+/g, function (u) { return '<a href="' + u + '" target="_blank" rel="noopener">' + u + '</a>'; }); }
  function toast(msg, bad) {
    $$('.v-toast').forEach(function (x) { x.remove(); });
    var t = document.createElement('div'); t.className = 'v-toast' + (bad ? ' bad' : ''); t.setAttribute('role', bad ? 'alert' : 'status'); t.textContent = msg;
    document.body.appendChild(t); setTimeout(function () { t.remove(); }, bad ? 6000 : 3500);
  }
  function busy(btn, label) { if (!btn) return function () {}; var h = btn.innerHTML; btn.disabled = true; btn.innerHTML = '<span class="spin" aria-hidden="true"></span>' + esc(label); return function () { btn.disabled = false; btn.innerHTML = h; }; }
  async function rpc(fn, args) {
    var r = await sb.rpc(fn, args || {});
    if (r.error) { var e = new Error(/fetch/i.test(r.error.message || '') ? '인터넷 연결을 확인하고 다시 해 주세요.' : r.error.message || '처리하지 못했어요.'); e.code = r.error.code; e.status = r.status; throw e; }
    return r.data;
  }
  async function mailFn(path, body) {
    var r = await sb.functions.invoke('villa-mail/' + path, { body: body || {}, region: 'ap-northeast-2' });
    if (!r.error) return r.data;
    var c = r.error.context, m = '', st = c && c.status;
    if (c && typeof c.json === 'function') try { var j = await c.json(); if (j.code !== 'NOT_FOUND') m = j.message || ''; } catch (e) {}
    throw new Error(m || (st === 404 || !st ? '메일 서버 함수(villa-mail)가 아직 배포되지 않았거나 연결되지 않아요.' : '메일을 보내지 못했어요. (' + st + ')'));
  }
  // 예약은 이미 저장됐으므로 메일 발송 실패는 막지 않음(5분마다 다시 보냄, 관리자 화면에 표시)
  function rvAfter() { if (location.hash === '#my') viewMy(); else reviews(); }
  function sendMails() { return mailFn('flush').catch(function () { return null; }); }

  /* ───── 틀 ───── */
  function shell(body) {
    var me = V.home && V.home.me;
    return '<header class="top"><div class="wrap top-in"><a class="brand" href="../#portal" aria-label="엔투소프트 통합 포털"><img src="' + LOGO + '" alt="N2SOFT"><i aria-hidden="true"></i><span>통합 포털</span></a>' +
      '<nav class="nav" aria-label="주요 메뉴"><a href="../#portal">서비스</a><a href="../#pick">N2 픽</a><a href="../games/"><span><span class="nv-l">미니</span>게임</span></a>' +
      (me && me.role !== 'member' ? '<a href="../#admin"><span>관리<span class="nv-l"> 콘솔</span></span></a>' : '') + '</nav>' +
      (me ? '<div class="me"><button class="av" type="button" data-act="menu" id="v-av" aria-expanded="false" aria-controls="v-menu" aria-label="내 계정: ' + esc(me.name) + '">' + esc(me.name.charAt(0)) + '</button>' +
        '<div class="menu" id="v-menu" hidden><div class="m-who"><b>' + esc(me.name) + '</b><span>' + esc(me.email) + '</span><span class="m-tags"><em>' + esc(me.dept) + '</em><em>' + (ROLE[me.role] || '') + '</em></span></div>' +
        '<button class="m-out" type="button" data-act="logout">로그아웃</button></div></div>' : '') +
      '</div></header><main id="main" class="vmain">' + body + '</main><footer class="foot"><div class="wrap">© N2SOFT</div></footer>';
  }
  function tabs(cur) {
    var t = [['book', '예약하기'], ['my', '내 예약']]; if (V.home.me.role === 'admin') t.push(['admin', '별장 관리']);
    return '<nav class="v-tabs" aria-label="별장예약 메뉴">' + t.map(function (x) { return '<a href="#' + x[0] + '"' + (x[0] === cur ? ' aria-current="page"' : '') + '>' + x[1] + '</a>'; }).join('') + '</nav>';
  }
  function fatal(title, msg) { app.innerHTML = shell('<div class="wrap v-fatal"><h1>' + esc(title) + '</h1><p class="lead">' + esc(msg) + '</p><p><a class="btn btn-o" href="../">통합 포털로</a></p></div>'); }

  /* ───── 서랍 ───── */
  var back = null;
  function drawer(title, body, foot) {
    closeDrawer(true); back = back || document.activeElement;
    var el = document.createElement('div'); el.className = 'drw'; el.id = 'v-drw';
    el.innerHTML = '<div class="scrim" data-act="close"></div><section class="drawer" role="dialog" aria-modal="true" aria-labelledby="v-dt"><div class="dr-h"><h2 id="v-dt">' + esc(title) + '</h2>' +
      '<button class="x" type="button" data-act="close" aria-label="닫기"><svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button></div>' +
      '<div class="dr-b">' + body + '</div>' + (foot ? '<div class="dr-f">' + foot + '</div>' : '') + '</section>';
    document.body.appendChild(el); document.body.classList.add('lock'); ($('[autofocus]', el) || $('.x', el)).focus(); return el;
  }
  function closeDrawer(instant) {
    var d = $('#v-drw'); if (!d) return; d.removeAttribute('id'); document.body.classList.remove('lock');
    if (instant) return d.remove();
    d.classList.add('closing'); setTimeout(function () { d.remove(); }, 210);
    if (back && document.contains(back)) back.focus(); back = null;
  }

  /* ───── 예약하기 ───── */
  var B = { villa: null, busy: {}, month: '', in: '', out: '', guests: 2, memo: '' };
  function villa() { return V.home.villas.filter(function (v) { return v.id === B.villa; })[0] || V.home.villas[0]; }
  function sec(id, title, body) { return body ? '<section class="v-sec" id="' + id + '"><h2>' + title + '</h2>' + body + '</section>' : ''; }
  async function viewBook() {
    var H = V.home, v = villa();
    if (!v) {
      app.innerHTML = shell('<div class="wrap">' + tabs('book') + '<div class="v-empty"><h1>별장 예약을 준비하고 있어요</h1><p>' + (H.me.role === 'admin' ? '별장 관리에서 소개와 사진을 넣고 \'예약 받기\'를 켜면 직원에게 보여요.' : '준비되면 여기에서 예약할 수 있어요.') + '</p>' +
        (H.me.role === 'admin' ? '<a class="btn btn-p" href="#admin/villa">별장 소개 넣기</a>' : '') + '</div></div>'); return;
    }
    B.villa = v.id; B.month = B.month || monthOf(H.today); B.busy = null;
    var fac = v.facilities.split('\n').map(function (x) { return x.trim(); }).filter(Boolean), q = encodeURIComponent(v.address);
    var ph = v.photos, more = ph.length - 5;
    app.innerHTML = shell('<div class="wrap">' + tabs('book') +
      (H.villas.length > 1 ? '<div class="v-pick" role="group" aria-label="별장 고르기">' + H.villas.map(function (x) { return '<button class="tg" type="button" data-act="villa" data-id="' + x.id + '" aria-pressed="' + (x.id === v.id) + '">' + esc(x.name) + '</button>'; }).join('') + '</div>' : '') +
      '<div class="v-title"><h1>' + esc(v.name) + '</h1>' + (v.tagline ? '<p class="lead">' + esc(v.tagline) + '</p>' : '') + '</div>' +
      (ph.length ? '<div class="v-gal n' + Math.min(ph.length, 5) + '">' + ph.slice(0, 5).map(function (p, i) {
        return '<button type="button" data-act="photo" data-i="' + i + '" aria-label="사진 크게 보기: ' + esc(p.caption || (i + 1) + '번째') + '"><img src="' + p.thumb + '" alt="' + esc(p.caption) + '"' + (i === 0 ? ' data-full="' + p.id + '"' : '') + '>' + (i === 4 && more > 0 ? '<span>+' + more + '장</span>' : '') + '</button>'; }).join('') + '</div>' : '') +
      '<div class="v-cols"><div class="v-info">' +
        sec('s-desc', '소개', v.description.trim() && '<p class="v-txt">' + text(v.description) + '</p>') +
        sec('s-fac', '시설', fac.length ? '<ul class="v-fac">' + fac.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>' : '') +
        sec('s-stay', '이용 안내', v.stay_info.trim() && '<p class="v-txt">' + text(v.stay_info) + '</p>') +
        sec('s-way', '찾아가는 길', (v.address || v.directions.trim()) && (v.address ? '<p class="v-addr"><b>' + esc(v.address) + '</b><button class="btn-t btn-sm" type="button" data-act="copy" data-v="' + esc(v.address) + '">주소 복사</button></p><p class="v-maps"><a class="btn btn-o btn-sm" target="_blank" rel="noopener" href="https://map.naver.com/p/search/' + q + '">네이버 지도</a><a class="btn btn-o btn-sm" target="_blank" rel="noopener" href="https://map.kakao.com/link/search/' + q + '">카카오맵</a></p>' : '') +
          (v.directions.trim() ? '<p class="v-txt">' + text(v.directions) + '</p>' : '')) +
        (H.settings.contact ? sec('s-ask', '문의', '<p class="v-txt">' + text(H.settings.contact) + '</p>') : '') + sec('s-rv', '후기', '<div id="v-rv"><p class="hint">불러오는 중…</p></div>') +
      '</div><aside class="v-panel" id="v-panel" aria-label="예약"></aside></div></div>');
    panel();
    var big = $('[data-full]'); if (big) rpc('villa_photo', { p_id: big.dataset.full }).then(function (s) { if (s) big.src = s; }, function () {});
    reviews(); await loadBusy();
  }
  async function loadBusy() {
    var id = B.villa;
    try { var rows = await rpc('villa_busy', { p_villa: id }); if (id !== B.villa) return; B.busy = {}; rows.forEach(function (r) { B.busy[r.d] = r.k; }); B.err = ''; }
    catch (e) { B.err = e.message; }
    panel();
  }
  function freeRange(a, b) { for (var d = a; d < b; d = add(d, 1)) if (B.busy[d]) return false; return true; }
  function calendar() {
    var H = V.home, m = B.month, first = m + '-01', last = monthEnd(m), lead = D(first).getUTCDay(), cells = '', hol = [];
    for (var i = 0; i < lead; i++) cells += '<span></span>';
    for (var d = first; d <= last; d = add(d, 1)) {
      var hn = holi(d), k = B.busy && B.busy[d], past = d < H.today, closed = d > H.open_until;
      // 입실일을 고른 뒤에는, 뒤따르는 첫 '차 있는 날'도 퇴실일로는 고를 수 있음
      var asOut = B.in && !B.out && d > B.in && add(d, -1) <= H.open_until && B.busy && freeRange(B.in, d);
      var off = !B.busy || past || (!asOut && (k || closed));
      var cls = past || closed ? ' off' : k ? ' ' + k : ''; if (asOut && (k || closed)) cls += ' out-ok';
      if (d === B.in) cls += ' sel in' + (B.out ? ' has' : ''); if (d === B.out) cls += ' sel out'; if (B.out && d > B.in && d < B.out) cls += ' mid'; if (d === H.today) cls += ' today'; if (hn || D(d).getUTCDay() === 0) cls += ' red'; if (hn) hol.push((+d.slice(8)) + '일 ' + hn);
      var say = past ? '지난 날' : closed ? '아직 안 열림' : k === 'mine' ? '내 예약' : k === 'block' ? '예약 불가' : k ? '예약됨' : '예약 가능';
      cells += '<button type="button" class="cd' + cls + '" data-act="day" data-d="' + d + '"' + (off ? ' disabled' : '') + ' aria-label="' + mdw(d) + (hn ? ' ' + hn : '') + ', ' + (asOut && k ? '퇴실 가능' : say) + '"' + (d === B.in || d === B.out ? ' aria-pressed="true"' : '') + '><b>' + (+d.slice(8)) + '</b>' + (k === 'mine' && !past ? '<i>내 예약</i>' : hn ? '<i>' + esc(holiShort(d)) + '</i>' : '') + '</button>';
    }
    return '<div class="cal"><div class="cal-h"><button type="button" class="cal-n" data-act="mon" data-v="-1" aria-label="이전 달"' + (m <= monthOf(H.today) ? ' disabled' : '') + '>‹</button><b aria-live="polite">' + m.slice(0, 4) + '년 ' + (+m.slice(5)) + '월</b>' +
      '<button type="button" class="cal-n" data-act="mon" data-v="1" aria-label="다음 달"' + (m >= monthOf(H.open_until) ? ' disabled' : '') + '>›</button></div><div class="cal-g cal-w" aria-hidden="true">' + WEEK.map(function (w) { return '<span>' + w + '</span>'; }).join('') + '</div><div class="cal-g">' + cells + '</div>' +
      '<p class="cal-k"><span><i class="k-free"></i>가능</span><span><i class="k-busy"></i>예약됨·불가</span></p>' + (hol.length ? '<p class="cal-hol"><b>공휴일</b> ' + esc(hol.join(', ')) + '</p>' : '') + '</div>';
  }
  function quotaCheck() {   // 고른 밤을 해마다 평일·휴일로 나눠 남은 일수와 비교
    var m = {}, out = [];
    for (var d = B.in; d < B.out; d = add(d, 1)) { var k = d.slice(0, 4) + (isH(d) ? 'h' : 'w'); m[k] = (m[k] || 0) + 1; }
    Object.keys(m).sort().reverse().sort(function (a, b) { return a.slice(0, 4) - b.slice(0, 4); }).forEach(function (k) {
      var h = k[4] === 'h', q = V.home.quota.filter(function (x) { return x.year === +k.slice(0, 4); })[0], z = q ? (h ? q.hd : q.wd) : { total: 0, used: 0 };
      out.push({ year: k.slice(0, 4), h: h, kind: h ? '휴일' : '평일', need: m[k], left: Math.max(0, z.total - z.used) });
    });
    return out;
  }
  function panel() {
    var el = $('#v-panel'); if (!el) return;
    var H = V.home, s = H.settings, f = document.activeElement, fk = el.contains(f) ? (f.dataset.d ? '[data-d="' + f.dataset.d + '"]' : f.dataset.act === 'mon' ? '[data-act=mon][data-v="' + f.dataset.v + '"]' : f.id ? '#' + f.id : '') : '';
    var sum = '', btn = '<button class="btn btn-p btn-lg" type="button" disabled>날짜를 골라 주세요</button>';
    if (B.in && !B.out) { sum = '<p class="v-sum"><b>' + mdw(B.in) + ' 입실</b><br>퇴실일을 골라 주세요.</p>'; btn = '<button class="btn btn-p btn-lg" type="button" disabled>퇴실일을 골라 주세요</button>'; }
    if (B.in && B.out) {
      var qs = quotaCheck(), bad = qs.filter(function (q) { return q.need > q.left; })[0], late = diff(H.today, B.in) < s.cancel_days || B.in === H.today;
      sum = '<div class="v-sum"><b>' + mdw(B.in) + ' → ' + mdw(B.out) + '</b><span>' + split(diff(B.in, B.out), qs.reduce(function (n, q) { return n + (q.h ? q.need : 0); }, 0)) + '</span></div>' +
        (bad ? '<p class="err" role="alert">' + bad.year + '년에 남은 ' + bad.kind + ' 일수가 ' + bad.left + '박이라 ' + bad.kind + ' ' + bad.need + '박을 예약할 수 없어요. 일수가 더 필요하면 관리자에게 요청해 주세요.</p>'
             : '<p class="hint">예약하면 ' + qs.map(function (q) { return q.year + '년 ' + q.kind + ' ' + (q.left - q.need) + '박'; }).join(', ') + ' 남아요.</p>') +
        '<div class="field v-guest"><label for="b-guests">인원</label><div class="stp"><button type="button" data-act="guest" data-v="-1" aria-label="한 명 줄이기"' + (B.guests <= 1 ? ' disabled' : '') + '>−</button><output id="b-guests" aria-live="polite">' + B.guests + '명</output><button type="button" data-act="guest" data-v="1" aria-label="한 명 늘리기">+</button></div></div>' +
        '<div class="field"><label for="b-memo">메모 <span class="n">(선택)</span></label><textarea class="in" id="b-memo" rows="2" maxlength="500" placeholder="관리자에게 전할 말">' + esc(B.memo) + '</textarea></div>' +
        (late ? '<p class="v-late">입실이 가까워 예약한 뒤에는 직접 취소할 수 없어요. 취소는 관리자에게 요청해야 해요.</p>' : '<p class="hint">' + mdw(add(B.in, -Math.max(1, s.cancel_days))) + '까지 직접 취소할 수 있어요.</p>');
      btn = '<button class="btn btn-p btn-lg" type="button" data-act="book"' + (bad ? ' disabled' : '') + '>예약하기</button>';
    }
    el.innerHTML = leftBox() + (B.err ? '<p class="err" role="alert">' + esc(B.err) + ' <button class="btn-t btn-sm" type="button" data-act="rebusy">다시 불러오기</button></p>' : calendar()) +
      '<p class="hint v-open">' + md(H.open_until) + '까지 예약할 수 있어요. ' + md(H.next_open) + '에 ' + (+addMonth(monthOf(H.open_until), 1).slice(5)) + '월 예약이 열려요.</p>' + sum + btn;
    if (fk) { var n = $(fk, el); if (n && !n.disabled) n.focus({ preventScroll: true }); }
  }

  /* ───── 내 예약 ───── */
  async function viewMy() {
    app.innerHTML = shell('<div class="wrap">' + tabs('my') + '<h1 class="v-h1">내 예약</h1><div id="v-my"><p class="hint">불러오는 중…</p></div></div>');
    var rows; try { rows = await rpc('villa_my'); } catch (e) { $('#v-my').innerHTML = '<p class="err" role="alert">' + esc(e.message) + '</p>'; return; }
    var box = $('#v-my'); if (!box) return;
    MY = rows;
    var H = V.home, s = H.settings, t = H.today, up = rows.filter(function (b) { return b.status === 'confirmed' && b.check_out >= t; }).reverse(), old = rows.filter(function (b) { return up.indexOf(b) < 0; });
    box.innerHTML = leftBox(' wide') +
      (up.length ? up.map(function (b) {
        var n = diff(t, b.check_in), st = n > 0 ? n + '일 뒤 입실' : b.check_out === t ? '오늘 퇴실' : n === 0 ? '오늘 입실' : '이용 중';
        return '<article class="v-card"><div class="vc-h"><div><span class="vc-st">예약 확정 · ' + st + '</span><h2>' + mdw(b.check_in) + ' → ' + mdw(b.check_out) + '</h2><p class="hint">' + esc(b.villa) + ' · ' + split(b.nights, b.nights_h) + ' · ' + b.guests + '명' + (b.by_admin ? ' · 관리자가 대신 예약' : '') + (b.charge ? '' : ' · 일수 차감 없음') + '</p></div>' +
          (b.can_cancel ? '<button class="btn btn-o btn-sm" type="button" data-act="cancel" data-id="' + b.id + '" data-t="' + mdw(b.check_in) + ' ' + b.nights + '박">예약 취소</button>' : '') + '</div>' + (b.memo ? '<p class="v-txt vc-memo">' + esc(b.memo) + '</p>' : '') +
          '<div class="vc-acc"><b>출입 정보</b>' + (b.access_info != null ? '<p class="v-txt">' + (b.access_info.trim() ? text(b.access_info) : '아직 등록되지 않았어요. 관리자에게 문의해 주세요.') + '</p>' : '<p class="hint">' + mdw(b.access_from) + '부터 여기에서 볼 수 있어요.</p>') + '</div>' +
          (b.can_review ? '<div><button class="btn btn-o btn-sm" type="button" data-act="rvOpen" data-id="' + b.id + '">' + (b.review ? '후기 고치기' : '후기 쓰기') + '</button></div>' : '') +
          (b.can_cancel ? '' : n >= 0 ? '<p class="v-late">' + esc(s.cancel_notice) + (s.contact ? '<br>' + text(s.contact) : '') + '</p>' : '') + '</article>';
      }).join('') : '<div class="v-empty"><h2>예정된 예약이 없어요</h2><a class="btn btn-p" href="#book">날짜 고르기</a></div>') +
      (old.length ? '<h2 class="v-h2">지난 예약</h2><ul class="v-old">' + old.map(function (b) { return '<li><b>' + ymdw(b.check_in) + '</b><span>' + esc(b.villa) + ' · ' + b.nights + '박 · ' + b.guests + '명</span><em>' + (b.status === 'cancelled' ? '취소됨' + (b.cancelled_by_me ? '' : ' · ' + esc(b.cancel_reason)) : '이용 완료') + '</em>' + (b.can_review ? '<button class="btn btn-o btn-sm" type="button" data-act="rvOpen" data-id="' + b.id + '">' + (b.review ? '후기 고치기' : '후기 쓰기') + '</button>' : '') + '</li>'; }).join('') + '</ul>' : '');
  }

  /* ───── 후기 ───── */
  var MY = [], RV = { rows: [], total: 0 }, F = null;
  async function reviews(more) {
    var id = B.villa; if (!more) RV = { rows: [], total: 0 };
    var r; try { r = await rpc('villa_reviews_of', { p_villa: id, p_skip: RV.rows.length }); } catch (e) { var x = $('#v-rv'); if (x) x.innerHTML = '<p class="err">' + esc(e.message) + '</p>'; return; }
    if (id !== B.villa) return;
    RV.total = r.total; RV.rows = RV.rows.concat(r.rows);
    var box = $('#v-rv'); if (!box) return;
    $('#s-rv h2').innerHTML = '후기' + (RV.total ? ' <span class="n">' + RV.total + '</span>' : '');
    box.innerHTML = RV.rows.length ? RV.rows.map(function (x, i) {
      return '<article class="rv"><header><b>' + esc(x.name) + '</b><span>' + esc(x.dept) + ' · ' + x.check_in.slice(0, 4) + '년 ' + (+x.check_in.slice(5, 7)) + '월, ' + x.nights + '박</span></header><p class="v-txt">' + text(x.body) + '</p>' +
        (x.photos.length ? '<div class="rv-ph">' + x.photos.map(function (p, k) { return '<button type="button" data-act="rvPhoto" data-r="' + i + '" data-i="' + k + '" aria-label="' + esc(x.name) + '님 후기 사진 ' + (k + 1) + ' 크게 보기"><img src="' + p.thumb + '" alt=""></button>'; }).join('') + '</div>' : '') +
        (x.mine || V.home.me.role === 'admin' ? '<p class="rv-act">' + (x.mine ? '<button class="btn-t btn-sm" type="button" data-act="rvEdit" data-r="' + i + '">고치기</button>' : '') + '<button class="btn-t btn-sm" type="button" data-act="rvDel" data-id="' + x.id + '">삭제</button></p>' : '') + '</article>'; }).join('') +
        (RV.rows.length < RV.total ? '<button class="btn btn-o" type="button" data-act="rvMore">후기 더 보기</button>' : '') : '<p class="hint">아직 후기가 없어요. 별장을 다녀오면 \'내 예약\'에서 쓸 수 있어요.</p>';
  }
  function rvForm(b) {   // b: {id: 예약, title, review: {id, body, photos} 또는 null}
    F = { booking: b.id, id: b.review && b.review.id, keep: b.review ? b.review.photos.slice() : [], add: [], busy: false };
    drawer(b.review ? '후기 고치기' : '후기 쓰기', '<p class="hint">' + esc(b.title) + '</p><div class="field"><label for="r-body">후기</label><textarea class="in" id="r-body" rows="7" maxlength="2000" placeholder="좋았던 점, 다음에 갈 분에게 알려 주고 싶은 점" autofocus>' + esc(b.review ? b.review.body : '') + '</textarea></div>' +
      '<fieldset class="field"><legend>사진 <span class="n">(선택, 5장까지)</span></legend><div id="r-ph"></div></fieldset><p class="hint">이름, 부서와 함께 모든 직원에게 보여요.</p><p class="err" id="r-err" role="alert" hidden></p>',
      (b.review ? '<button class="btn btn-t" type="button" data-act="rvDel" data-id="' + b.review.id + '">삭제</button><span class="grow"></span>' : '<button class="btn btn-t" type="button" data-act="close">닫기</button>') + '<button class="btn btn-p" type="button" data-act="rvSave">' + (b.review ? '저장' : '후기 올리기') + '</button>');
    rvPhotos();
  }
  function rvPhotos() {
    var box = $('#r-ph'); if (!box) return; var all = F.keep.concat(F.add);
    box.innerHTML = '<ul class="r-list">' + all.map(function (p, i) { return '<li><img src="' + p.thumb + '" alt="올릴 사진 ' + (i + 1) + '"><button type="button" data-act="rvRm" data-i="' + i + '" aria-label="사진 ' + (i + 1) + ' 빼기">✕</button></li>'; }).join('') + '</ul>' +
      (all.length < 5 ? '<input class="sr" type="file" id="r-file" accept="image/*" multiple><label class="btn btn-o" for="r-file" aria-disabled="' + F.busy + '">' + (F.busy ? '<span class="spin" aria-hidden="true"></span>사진 준비 중' : '사진 고르기') + '</label>' : '');
    var f = $('#r-file'); if (f) f.onchange = async function () {
      var me = F, files = Array.prototype.slice.call(f.files), room = 5 - me.keep.length - me.add.length, msg = files.length > room ? '사진은 5장까지라 ' + room + '장만 넣었어요.' : '';
      me.busy = true; rvPhotos();
      for (var i = 0; i < Math.min(files.length, room); i++) try { me.add.push(await toPhoto(files[i], 1400, 850000, 420)); } catch (e) { msg = files[i].name + ': ' + e.message; }
      me.busy = false; if (F === me) rvPhotos(); if (msg) toast(msg, true);
    };
  }

  /* ───── 사진 크게 보기 ───── */
  var L = null;
  function light(i, list) {
    var ph = list || (L && L.ph) || villa().photos; L = { ph: ph, i: (i + ph.length) % ph.length, back: L ? L.back : document.activeElement };
    var el = $('#v-light'); if (!el) { el = document.createElement('div'); el.id = 'v-light'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', '별장 사진'); document.body.appendChild(el); document.body.classList.add('lock'); }
    var p = ph[L.i], at = L.i;
    el.innerHTML = '<button type="button" class="lx" data-act="lclose" aria-label="닫기">✕</button>' + (ph.length > 1 ? '<button type="button" class="lp" data-act="photo" data-i="' + (at - 1) + '" aria-label="이전 사진">‹</button><button type="button" class="ln" data-act="photo" data-i="' + (at + 1) + '" aria-label="다음 사진">›</button>' : '') +
      '<figure><img src="' + p.thumb + '" alt="' + esc(p.caption || '') + '"><figcaption>' + (p.caption ? esc(p.caption) + ' · ' : '') + (at + 1) + ' / ' + ph.length + '</figcaption></figure>';
    $('.lx', el).focus();
    rpc('villa_photo', { p_id: p.id }).then(function (s) { if (L && L.i === at && s) $('#v-light img').src = s; }, function () {});
  }
  function lclose() { var el = $('#v-light'); if (!el) return; el.remove(); document.body.classList.remove('lock'); if (L && L.back && document.contains(L.back)) L.back.focus(); L = null; }

  /* ───── 동작 ───── */
  Object.assign(V.acts, {
    menu: function () { var m = $('#v-menu'); m.hidden = !m.hidden; $('#v-av').setAttribute('aria-expanded', String(!m.hidden)); },
    logout: async function () { try { await sb.auth.signOut(); } catch (e) {} location.href = '../'; },
    close: function () { closeDrawer(); }, lclose: lclose, photo: function (el) { light(+el.dataset.i); }, rvPhoto: function (el) { L = null; light(+el.dataset.i, RV.rows[+el.dataset.r].photos); }, rvMore: function () { reviews(true); },
    rvOpen: function (el) { var b = MY.filter(function (x) { return x.id === el.dataset.id; })[0]; rvForm({ id: b.id, title: b.villa + ' · ' + mdw(b.check_in) + ' ' + b.nights + '박', review: b.review }); },
    rvEdit: function (el) { var x = RV.rows[+el.dataset.r]; rvForm({ id: x.booking_id, title: villa().name + ' · ' + mdw(x.check_in) + ' ' + x.nights + '박', review: x }); },
    rvRm: function (el) { var i = +el.dataset.i; if (i < F.keep.length) F.keep.splice(i, 1); else F.add.splice(i - F.keep.length, 1); rvPhotos(); },
    rvSave: async function (el) {
      var er = $('#r-err'), body = $('#r-body').value; er.hidden = true;
      if (!body.trim()) { er.textContent = '후기 내용을 적어 주세요.'; er.hidden = false; $('#r-body').focus(); return; }
      if (F.busy) { er.textContent = '사진을 준비하고 있어요. 잠시 뒤에 눌러 주세요.'; er.hidden = false; return; }
      var done = busy(el, '올리는 중');
      try { await rpc('villa_review_save', { p_booking: F.booking, p_body: body, p_keep: F.keep.map(function (p) { return p.id; }), p_new: F.add }); } catch (e) { done(); er.textContent = e.message; er.hidden = false; return; }
      toast(F.id ? '후기를 고쳤어요.' : '후기를 올렸어요. 고마워요!'); closeDrawer(); rvAfter();
    },
    rvDel: async function (el) { if (!confirm('이 후기와 사진을 지울까요?')) return; try { await rpc('villa_review_delete', { p_id: el.dataset.id }); toast('후기를 지웠어요.'); closeDrawer(); rvAfter(); } catch (e) { toast(e.message, true); } },
    rebusy: loadBusy,
    villa: function (el) { B.villa = el.dataset.id; B.in = B.out = ''; viewBook(); },
    copy: function (el) { navigator.clipboard.writeText(el.dataset.v).then(function () { toast('주소를 복사했어요.'); }, function () { toast('복사하지 못했어요. 주소를 길게 눌러 복사해 주세요.', true); }); },
    mon: function (el) { B.month = addMonth(B.month, +el.dataset.v); panel(); },
    guest: function (el) { B.guests = Math.min(99, Math.max(1, B.guests + +el.dataset.v)); var a = el.dataset.v; panel(); var n = $('[data-act=guest][data-v="' + a + '"]'); if (n && !n.disabled) n.focus(); },
    day: function (el) {
      var d = el.dataset.d;
      if (B.in && !B.out && d > B.in && freeRange(B.in, d)) B.out = d;
      else if (B.busy[d] || d > V.home.open_until) return;
      else { B.in = d; B.out = ''; }
      panel();
    },
    book: async function (el) {
      var done = busy(el, '예약하는 중');
      try { await rpc('villa_book', { p_villa: B.villa, p_in: B.in, p_out: B.out, p_guests: B.guests, p_memo: B.memo }); }
      catch (e) { done(); toast(e.message, true); if (/이미 예약/.test(e.message)) { B.in = B.out = ''; loadBusy(); } return; }
      B.in = B.out = B.memo = ''; toast('예약이 확정됐어요.'); sendMails(); await refresh(); location.hash = '#my';
    },
    cancel: async function (el) {
      if (!confirm(el.dataset.t + ' 예약을 취소할까요? 일수는 돌려받아요.')) return;
      var done = busy(el, '취소하는 중');
      try { await rpc('villa_cancel', { p_id: el.dataset.id }); toast('예약을 취소했어요.'); sendMails(); } catch (e) { done(); toast(e.message, true); }
      await refresh(); route();
    }
  });
  document.addEventListener('click', function (e) {
    var m = $('#v-menu'); if (m && !m.hidden && !e.target.closest('.me')) { m.hidden = true; $('#v-av').setAttribute('aria-expanded', 'false'); }
    var el = e.target.closest('[data-act]'); if (!el || el.disabled || !V.acts[el.dataset.act]) return;
    if (el.type !== 'checkbox' && el.type !== 'radio') e.preventDefault();
    V.acts[el.dataset.act](el, e);
  });
  document.addEventListener('input', function (e) { if (e.target.id === 'b-memo') B.memo = e.target.value; if (e.target.closest('[data-dirty]')) V.dirty = true; });
  document.addEventListener('keydown', function (e) {
    if ($('#v-light')) { if (e.key === 'Escape') lclose(); if (e.key === 'ArrowLeft') light(L.i - 1); if (e.key === 'ArrowRight') light(L.i + 1); }
    else if (e.key === 'Escape') closeDrawer();
    if (e.key === 'Tab') {
      var box = $('#v-light') || $('#v-drw'); if (!box) return;
      var f = $$('button:not([disabled]),input:not([disabled]),select,textarea,a[href]', box).filter(function (x) { return x.offsetParent !== null || x.getClientRects().length; }); if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
    }
  });
  window.addEventListener('beforeunload', function (e) { if (V.dirty) { e.preventDefault(); e.returnValue = ''; } });

  /* ───── 시작 ───── */
  async function refresh() { try { V.home = await rpc('villa_home'); } catch (e) { toast(e.message, true); } }
  var lastHash = '';
  function route() {
    if (V.dirty && location.hash !== lastHash) {
      if (!confirm('저장하지 않은 내용이 있어요. 그냥 나갈까요?')) { history.replaceState(null, '', lastHash || '#book'); return; }
    }
    V.dirty = false; var moved = lastHash !== location.hash; lastHash = location.hash; closeDrawer(true); lclose();
    var h = location.hash.slice(1).split('/');
    if (h[0] === 'admin' && V.home.me.role === 'admin') V.admin(h[1] || 'now'); else if (h[0] === 'my') viewMy(); else viewBook();
    if (moved) window.scrollTo(0, 0);
  }
  function toLogin() {
    var last = 0; try { last = Number(sessionStorage.getItem(SSO_KEY)) || 0; } catch (e) {}
    if (Date.now() - last < 15000) return fatal('로그인이 필요해요', '포털에서 로그인한 뒤 다시 열어 주세요.');
    try { sessionStorage.setItem(SSO_KEY, String(Date.now())); } catch (e) {}
    location.replace('../?next=' + encodeURIComponent(location.href));
  }
  Object.assign(V, { esc: esc, holi: holi, holiShort: holiShort, split: split, toPhoto: toPhoto, $: $, $$: $$, add: add, diff: diff, D: D, md: md, mdw: mdw, ymdw: ymdw, monthOf: monthOf, addMonth: addMonth, monthEnd: monthEnd, WEEK: WEEK, toast: toast, busy: busy, rpc: rpc, mailFn: mailFn, sendMails: sendMails, shell: shell, tabs: tabs, drawer: drawer, closeDrawer: closeDrawer, refresh: refresh, route: route, app: app });
  async function boot() {
    if (!window.supabase || !C.SUPABASE_URL || !C.SUPABASE_KEY) return fatal('설정을 읽지 못했어요', '포털 설정(config.js)을 읽지 못했어요. 포털 관리자에게 알려 주세요.');
    sb = window.supabase.createClient(C.SUPABASE_URL, C.SUPABASE_KEY, { auth: { storage: authStorage, persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } });
    var s = null; try { s = (await sb.auth.getSession()).data.session; } catch (e) {}
    if (!s) return toLogin();
    try { V.home = await rpc('villa_home'); try { sessionStorage.removeItem(SSO_KEY); } catch (e) {} }
    catch (e) {
      if (e.code === 'PGRST202' || e.code === '42883') return fatal('준비 중이에요', '별장예약 DB 설정이 아직 없어요. Supabase에서 supabase/upgrade-villa.sql을 실행해 주세요.');
      if (e.code !== 'P0001' && (e.status === 401 || /^PGRST30/.test(e.code || '') || /JWT/i.test(e.message))) return toLogin();
      return fatal('들어갈 수 없어요', e.message);
    }
    window.addEventListener('hashchange', route); lastHash = location.hash; route();
  }
  document.addEventListener('DOMContentLoaded', boot);
})();
