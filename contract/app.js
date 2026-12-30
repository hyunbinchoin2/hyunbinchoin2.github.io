/* 계약·계산서 관리 (/contract/)
   - 포털 관리자가 지정한 사람만 씁니다. 지정 여부는 DB 함수(ct_*)가 매번 확인하고, 아니면 데이터가 내려오지 않습니다.
   - 계약 정보는 이 파일에 없습니다. 로그인한 뒤 DB에서 받습니다.
   - 매출(sale)은 계산서 발행·입금, 매입(buy)은 계산서 받음·지급을 체크합니다. */
(function () {
  'use strict';
  var C = window.PORTAL_CONFIG || {}, app = document.getElementById('app');
  var LOGO = '../assets/n2soft-logo.png', SSO_KEY = 'n2ct:sso-at';
  var ROLE = { admin: '관리자', maker: '서비스 담당자', member: '일반 직원' };
  var authStorage = {
    getItem: function (k) { try { var v = sessionStorage.getItem(k); return v !== null ? v : localStorage.getItem(k); } catch (e) { return null; } },
    setItem: function (k, v) { try { if (localStorage.getItem('n2portal:keep') === '1') { localStorage.setItem(k, v); sessionStorage.removeItem(k); } else { sessionStorage.setItem(k, v); localStorage.removeItem(k); } } catch (e) {} },
    removeItem: function (k) { try { localStorage.removeItem(k); sessionStorage.removeItem(k); } catch (e) {} }
  };
  var sb = null, H = null, acts = {}, dirty = false;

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
  function toast(msg, bad) {
    $$('.v-toast').forEach(function (x) { x.remove(); });
    var t = document.createElement('div'); t.className = 'v-toast' + (bad ? ' bad' : ''); t.setAttribute('role', bad ? 'alert' : 'status'); t.textContent = msg;
    document.body.appendChild(t); setTimeout(function () { t.remove(); }, bad ? 6000 : 3500);
  }
  function busy(btn, label) { if (!btn) return function () {}; var h = btn.innerHTML; btn.disabled = true; btn.innerHTML = '<span class="spin" aria-hidden="true"></span>' + esc(label); return function () { btn.disabled = false; btn.innerHTML = h; }; }
  // OTP 시간이 끝났으면 화면은 그대로 두고 번호만 다시 받은 뒤 이어서 처리(쓰던 내용이 사라지지 않게)
  async function rpc(fn, args) {
    try { return await call(fn, args); } catch (e) { if (e.code !== 'P0001' || e.message !== 'OTP 확인이 필요해요.') throw e; await askOtp(); return call(fn, args); }
  }
  async function call(fn, args) {
    var r = await sb.rpc(fn, args || {});
    if (r.error) { var e = new Error(/fetch/i.test(r.error.message || '') ? '인터넷 연결을 확인하고 다시 해 주세요.' : r.error.message || '처리하지 못했어요.'); e.code = r.error.code; e.status = r.status; throw e; }
    return r.data;
  }
  async function mailFn(path, body) {
    var r = await sb.functions.invoke('contract-mail/' + path, { body: body || {}, region: 'ap-northeast-2' });
    if (!r.error) return r.data;
    var c = r.error.context, m = '', st = c && c.status;
    if (c && typeof c.json === 'function') try { var j = await c.json(); if (j.code !== 'NOT_FOUND') m = j.message || ''; } catch (e) {}
    throw new Error(m || (st === 404 || !st ? '메일 서버 함수(contract-mail)가 아직 배포되지 않았거나 연결되지 않아요.' : '메일을 보내지 못했어요. (' + st + ')'));
  }

  function text(s) { return esc(s).replace(/https?:\/\/[^\s<]+/g, function (u) { return '<a href="' + u + '" target="_blank" rel="noopener">' + u + '</a>'; }); }
  function num(n) { return Number(n || 0).toLocaleString('ko-KR'); }
  function won(n) { return num(n) + '원'; }
  function dot(s) { return s ? s.replace(/-/g, '.') : ''; }
  function stamp(iso) { var d = new Date(Date.parse(iso) + 9 * 36e5).toISOString(); return d.slice(0, 10).replace(/-/g, '.') + ' ' + d.slice(11, 16); }
  function who(e) { return e ? H.names[e] || (H.people.filter(function (p) { return p.email === e; })[0] || {}).name || e : ''; }
  function word(kind, what) { return what === 'invoice' ? (kind === 'sale' ? '계산서 발행' : '계산서 받음') : (kind === 'sale' ? '입금' : '지급'); }
  function opt(list, val) { return list.map(function (o) { return '<option value="' + esc(o[0]) + '"' + (String(o[0]) === String(val == null ? '' : val) ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join(''); }

  /* ───── 틀 ───── */
  function shell(body) {
    var me = H && H.me;
    return '<header class="top"><div class="wrap top-in"><a class="brand" href="../#portal" aria-label="엔투소프트 통합 포털"><img src="' + LOGO + '" alt="N2SOFT"><i aria-hidden="true"></i><span>통합 포털</span></a>' +
      '<nav class="nav" aria-label="주요 메뉴"><a href="../#portal">서비스</a><a href="../#pick">N2 픽</a><a href="../games/"><span><span class="nv-l">미니</span>게임</span></a>' + (me && me.role !== 'member' ? '<a href="../#admin"><span>관리<span class="nv-l"> 콘솔</span></span></a>' : '') + '</nav>' +
      (me ? '<div class="me"><button class="av" type="button" data-act="menu" id="v-av" aria-expanded="false" aria-controls="v-menu" aria-label="내 계정: ' + esc(me.name) + '">' + esc(me.name.charAt(0)) + '</button><div class="menu" id="v-menu" hidden><div class="m-who"><b>' + esc(me.name) + '</b><span>' + esc(me.email) + '</span><span class="m-tags"><em>' + esc(me.dept) + '</em><em>' + (ROLE[me.role] || '') + '</em></span></div>' + (H && !H.otp ? '<button class="m-lock" type="button" data-act="lock">이 페이지 잠그기</button>' : '') + '<button class="m-out" type="button" data-act="logout">로그아웃</button></div></div>' : '') +
      '</div></header><main id="main" class="cmain">' + body + '</main><footer class="foot"><div class="wrap">© N2SOFT</div></footer>';
  }
  function page(cur, body) {
    var t = H.allowed ? [['todo', '챙길 것'], ['list', '계약'], ['log', '이력']] : []; if (H.admin) t.push(['access', '접근 권한']);
    app.innerHTML = shell('<div class="wrap"><div class="c-top"><nav class="c-tabs" aria-label="계약 관리 메뉴">' + t.map(function (x) { return '<a href="#' + x[0] + '"' + (x[0] === cur ? ' aria-current="page"' : '') + '>' + x[1] + '</a>'; }).join('') + '</nav>' + (H.allowed && cur !== 'form' ? '<a class="btn btn-p" href="#new">계약 등록</a>' : '') + '</div>' + body + '</div>');
  }
  function fatal(title, msg) { app.innerHTML = shell('<div class="wrap c-fatal"><h1>' + esc(title) + '</h1><p class="lead">' + esc(msg) + '</p><p><a class="btn btn-o" href="../">통합 포털로</a></p></div>'); }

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

  /* ───── OTP ───── */
  var OTP_NAME = '엔투 계약관리';   // 인증 앱 목록에 보이는 이름
  function otpForm(id) { return '<form class="otp-f" id="' + id + '" novalidate><label for="' + id + '-c">인증 앱에 보이는 6자리 번호</label><input class="in" id="' + id + '-c" inputmode="numeric" autocomplete="one-time-code" maxlength="7" placeholder="000000"><p class="err" role="alert" hidden></p><button class="btn btn-p btn-lg" type="submit">확인</button></form>'; }
  function bindOtp(id, done, quiet) {
    var f = $('#' + id), i = $('input', f), er = $('.err', f), going = false;
    async function go() {
      if (going) return; going = true; er.hidden = true; var end = busy($('[type=submit]', f), '확인하는 중'), r;
      try { r = await call('ct_otp_verify', { p_code: i.value }); } catch (e) { r = { ok: false, message: e.message }; }
      going = false; end(); if (r.ok) return done(); er.textContent = r.message; er.hidden = false; i.value = ''; i.focus();
    }
    f.addEventListener('submit', function (e) { e.preventDefault(); e.stopPropagation(); go(); });
    i.addEventListener('input', function () { i.value = i.value.replace(/\D/g, '').slice(0, 6); if (i.value.length === 6) go(); }); if (!quiet) i.focus();
  }
  var asking = null;
  function askOtp() {
    if (asking) return asking;
    asking = new Promise(function (ok) {
      var back = document.activeElement, d = document.createElement('div'); d.className = 'otp-ov'; d.innerHTML = '<div class="otp-c" role="dialog" aria-modal="true" aria-labelledby="ov-h"><h2 id="ov-h">OTP를 다시 확인해 주세요</h2><p>오래 열어 두었거나 다른 창에서 이 페이지를 열고 닫으면 다시 확인해요. 쓰던 내용은 그대로 있어요.</p>' + otpForm('ov') + '</div>'; document.body.appendChild(d);
      d.addEventListener('keydown', function (e) { e.stopPropagation(); if (e.key === 'Tab') { var i = $('input', d), b = $('button', d); e.preventDefault(); (document.activeElement === i ? b : i).focus(); } });
      bindOtp('ov', function () { d.remove(); asking = null; if (back && back.focus) back.focus(); ok(); });
    });
    return asking;
  }
  async function viewOtp() {
    var done = async function () { await refresh(); route(); };
    if (H.otp === 'code') { app.innerHTML = shell('<div class="wrap"><div class="ct-otp"><h1>OTP 확인</h1><p>이 페이지에 들어올 때마다 확인해요.</p>' + otpForm('ot') + '<p class="hint">휴대폰을 바꿨거나 앱을 지웠다면 다른 포털 관리자에게 OTP 초기화를 부탁해 주세요.</p></div></div>'); return bindOtp('ot', done); }
    app.innerHTML = shell('<div class="wrap"><div class="ct-otp"><h1>OTP 등록</h1><p>이 페이지는 로그인한 뒤 휴대폰 인증 앱의 번호까지 확인해야 열려요. 처음 한 번만 등록하면 돼요.</p><div id="ot-b"><p class="hint">불러오는 중…</p></div></div></div>');
    var r; try { r = await call('ct_otp_start'); } catch (e) { $('#ot-b').innerHTML = '<p class="err">' + esc(e.message) + '</p>'; return; }
    var uri = 'otpauth://totp/' + encodeURIComponent(OTP_NAME) + ':' + encodeURIComponent(r.account) + '?secret=' + r.secret + '&issuer=' + encodeURIComponent(OTP_NAME), q = window.qrcode(0, 'M'); q.addData(uri); q.make();
    $('#ot-b').innerHTML = '<ol class="otp-s"><li><b>휴대폰에 인증 앱을 설치하세요</b><p>Google Authenticator나 Microsoft Authenticator면 돼요. 이미 있으면 그대로 쓰세요.</p></li><li><b>앱에서 + 를 누르고 QR 코드를 찍으세요</b><div class="otp-q">' + q.createSvgTag({ cellSize: 4, margin: 16, scalable: true, alt: 'OTP 등록 QR 코드' }) + '</div><p>지금 휴대폰으로 보고 있다면 <a href="' + esc(uri) + '">인증 앱에서 열기</a>를 누르거나, 아래 키를 앱에 직접 넣으세요.</p><p class="otp-k"><code>' + r.secret.replace(/(.{4})(?=.)/g, '$1 ') + '</code><button type="button" class="btn btn-o btn-sm" data-act="otpCopy" data-v="' + r.secret + '">키 복사</button></p></li><li><b>앱에 나온 번호를 넣으세요</b>' + otpForm('ot') + '</li></ol><p class="hint">QR 코드와 키는 비밀번호와 같아요. 캡처하거나 다른 사람에게 보내지 마세요.</p>';
    bindOtp('ot', function () { toast('OTP를 등록했어요.'); done(); }, true);
  }

  /* ───── 회차 상태 ───── */
  // lateInv 계산서 늦음, soonInv 30일 안 계산서, latePay 돈 늦음, waitPay 돈 기다림, plan 예정, done 완료
  // 기준일: 비우면 오늘. 지난 날이면 그날까지 발행·입금된 것만 처리된 것으로 봄(체크한 시각이 아니라 넣은 날짜로 판단). 앞날이면 지금 상태 그대로 그날이 됐을 때
  function base0() { return F.day || H.today; }
  function seen(d) { return d && d <= base0() ? d : null; }
  function stat(i) {
    var t = base0(), v = seen(i.invoice_on), q = seen(i.paid_on);
    if (v && q) return { k: 'done', d: q > v ? q : v, n: 0 };
    if (!v) { var n = diff(t, i.due); return { k: n < 0 ? 'lateInv' : n <= 30 ? 'soonInv' : 'plan', d: i.due, n: n }; }
    var p = add(v, i.pay_days), m = diff(t, p); return { k: m < 0 ? 'latePay' : 'waitPay', d: p, n: m };
  }
  function stText(c, i, s) {
    var inv = c.kind === 'sale' ? '발행' : '수취', pay = c.kind === 'sale' ? '입금' : '지급', day = s.n < 0 ? -s.n + '일 지남' : s.n === 0 ? (F.day ? '당일' : '오늘') : s.n + '일 남음';
    return { lateInv: [inv + ' 지연', day], soonInv: [s.n === 0 ? (F.day ? '당일 ' : '오늘 ') + inv : inv + ' 예정', day], plan: ['예정', day], latePay: [pay + ' 지연', day], waitPay: [pay + ' 대기', day], done: ['완료', ''] }[s.k];
  }
  // 세금계산서 발급 기한: 공급한 달의 다음 달 10일(매출, 발행 예정일이 지난 것만 안내)
  function legal(c, i, s) { if (c.kind !== 'sale' || s.k !== 'lateInv') return ''; var l = addMonth(monthOf(i.due), 1) + '-10', n = diff(base0(), l); return n < 0 ? '발급 기한 ' + md(l) + ' 지남' : '발급 기한 ' + md(l) + (n === 0 ? ' (당일)' : ' (' + n + '일 남음)'); }
  function all() { var r = []; H.contracts.forEach(function (c) { c.items.forEach(function (i) { r.push({ c: c, i: i, s: stat(i) }); }); }); return r; }
  function money(s, v) { return '<span class="amt"><b>' + won(s + v) + '</b><small>공급가액 ' + num(s) + '<br>VAT ' + num(v) + '</small></span>'; }
  // 기준일에는 아직 안 했고 그 뒤에 한 것
  function later(w, on) { return '<span class="ck lt"><b><i aria-hidden="true"></i>' + w + '</b><small>' + dot(on).slice(2) + '에 했어요</small></span>'; }
  function chk(c, i, what) {
    var on = what === 'invoice' ? i.invoice_on : i.paid_on, by = what === 'invoice' ? i.invoice_by : i.paid_by, w = word(c.kind, what);
    if (on && !seen(on)) return later(w, on);
    return on ? '<button type="button" class="ck on" data-act="un" data-id="' + i.id + '" data-w="' + what + '" aria-label="' + w + ' 체크됨, ' + md(on) + ', ' + esc(who(by)) + '. 눌러서 취소"><b><i aria-hidden="true">✓</i>' + w + '</b><small>' + dot(on).slice(2) + ' ' + esc(who(by)) + '</small></button>'
      : '<button type="button" class="ck" data-act="ck" data-id="' + i.id + '" data-w="' + what + '"><b><i aria-hidden="true"></i>' + w + '</b></button>';
  }
  function kindTag(c) { return '<em class="kd ' + c.kind + '">' + (c.kind === 'sale' ? '매출' : '매입') + '</em>'; }

  /* ───── 계약서 날인 ───── */
  // our 우리, their 상대방. 순서와 상관없이 둘 다 되면 완료
  function sideWord(s) { return s === 'our' ? '우리 날인' : '상대방 날인'; }
  function signed(c) { return !!(seen(c.our_on) && seen(c.their_on)); }
  function signText(c) { return signed(c) ? '완료' : seen(c.our_on) ? '상대방 날인 대기' : seen(c.their_on) ? '우리 날인 필요' : '날인 전'; }
  function signChk(c, s) {
    var on = c[s + '_on'], by = who(c[s + '_by']), w = sideWord(s);
    if (on && !seen(on)) return later(w, on);
    return on ? '<button type="button" class="ck on" data-act="unsign" data-id="' + c.id + '" data-s="' + s + '" aria-label="' + w + ' 체크됨, ' + md(on) + ', ' + esc(by) + '. 눌러서 취소"><b><i aria-hidden="true">✓</i>' + w + '</b><small>' + dot(on).slice(2) + ' ' + esc(by) + '</small></button>'
      : '<button type="button" class="ck" data-act="sign" data-id="' + c.id + '" data-s="' + s + '"><b><i aria-hidden="true"></i>' + w + '</b></button>';
  }

  /* ───── 챙길 것 ───── */
  var F = { kind: '', st: 'todo', q: '', mgr: '', sign: false, day: '' };
  var ST = [['lateInv', '계산서 지연'], ['latePay', '입금·지급 지연'], ['soonInv', '30일 안 계산서'], ['waitPay', '입금·지급 대기']];
  function base() {
    var q = F.q.trim().toLowerCase();
    return all().filter(function (x) { return (!F.kind || x.c.kind === F.kind) && (!F.mgr || (F.mgr === '-' ? !x.c.manager : x.c.manager === F.mgr)) && (!q || (x.c.partner + ' ' + x.c.name + ' ' + x.i.label + ' ' + x.i.memo).toLowerCase().indexOf(q) >= 0); });
  }
  function filterBar(id) {
    return dayBar() + '<div class="c-filter"><div class="seg" role="group" aria-label="매출·매입">' + [['', '전체'], ['sale', '매출'], ['buy', '매입']].map(function (k) { return '<button type="button" data-act="kind" data-v="' + k[0] + '" aria-pressed="' + (F.kind === k[0]) + '">' + k[1] + '</button>'; }).join('') + '</div>' +
      '<label class="sr" for="f-mgr">담당자</label><select class="in" id="f-mgr">' + opt([['', '담당자 전체'], ['-', '담당자 없음']].concat(H.people.map(function (p) { return [p.email, p.name]; })), F.mgr) + '</select><label class="sr" for="f-q">거래처·계약명 찾기</label><input class="in" id="f-q" type="search" placeholder="거래처·계약명 찾기" value="' + esc(F.q) + '"><span class="grow"></span><button class="btn btn-o btn-sm" type="button" data-act="csv" data-v="' + id + '">엑셀로 내려받기</button></div>';
  }
  function dayBar() {
    var on = !!F.day;
    return '<div class="c-day"><label for="f-day">기준일</label><button type="button" class="dn" data-act="dayGo" data-v="-1" aria-label="하루 전">‹</button><input class="in" type="date" id="f-day" min="2000-01-01" max="2099-12-31" value="' + base0() + '"><button type="button" class="dn" data-act="dayGo" data-v="1" aria-label="하루 뒤">›</button><button type="button" class="tg" data-act="dayEnd">지난달 말</button><button type="button" class="tg" data-act="dayNow"' + (on ? '' : ' hidden') + '>오늘로</button></div><div id="f-note" role="status">' + dayNote() + '</div>';
  }
  function dayNote() {
    if (!F.day) return ''; var past = F.day < H.today;
    return '<p class="c-asof"><b>' + ymdw(F.day) + ' 기준</b>이에요. ' + (past ? '그날까지 발행되고 입금된 것만 처리된 것으로 봐요.' : '지금 상태에서 더 체크하지 않고 그날이 됐을 때예요.') + '</p>';
  }
  var redraw = null;
  function setDay(d) { if (!d || d < '2000-01-01' || d > '2099-12-31') return; F.day = d === H.today ? '' : d; var i = $('#f-day'); if (i && i.value !== base0()) i.value = base0(); var b = $('[data-act=dayNow]'); if (b) b.hidden = !F.day; if ($('#f-note')) $('#f-note').innerHTML = dayNote(); if (redraw) redraw(); }
  function bindFilter(draw) { redraw = draw; $('#f-day').onchange = function () { setDay(this.value); }; var q = $('#f-q'), m = $('#f-mgr'); q.oninput = function () { F.q = q.value; draw(); }; m.onchange = function () { F.mgr = m.value; draw(); }; }
  function viewTodo() {
    page('todo', '<h1 class="sr">챙길 것</h1>' + filterBar('todo') + '<div id="t-box"></div>'); bindFilter(todoBox); todoBox();
  }
  function todoRows(r) {
    var o = { lateInv: 0, latePay: 0, soonInv: 1, waitPay: 1, plan: 2, done: 3 };
    return r.filter(function (x) { return F.st === 'all' || (F.st === 'todo' ? x.s.k !== 'done' && x.s.k !== 'plan' : x.s.k === F.st); })
      .sort(function (a, b) { return o[a.s.k] - o[b.s.k] || (a.s.k === 'done' ? b.s.d.localeCompare(a.s.d) : a.s.d.localeCompare(b.s.d)); });
  }
  function todoBox() {
    var r = base(), rows = todoRows(r), sum = function (k) { return r.filter(function (x) { return x.s.k === k; }); };
    $('#t-box').innerHTML = '<div class="tiles">' + ST.map(function (s) {
      var L = sum(s[0]), amt = function (k) { return L.filter(function (x) { return x.c.kind === k; }).reduce(function (n, x) { return n + x.i.supply + x.i.vat; }, 0); }, a = amt('sale'), b = amt('buy');
      return '<button type="button" class="tile2' + (/^late/.test(s[0]) && L.length ? ' red' : '') + '" data-act="st" data-v="' + s[0] + '" aria-pressed="' + (F.st === s[0]) + '"><span>' + s[1] + '</span><b>' + L.length + '건</b><small>' + (L.length ? [a ? '매출 ' + won(a) : '', b ? '매입 ' + won(b) : ''].filter(Boolean).join('<br>') : '없어요') + '</small></button>'; }).join('') + '</div>' +
      '<div class="c-more" role="group" aria-label="보기">' + [['todo', '챙길 것만'], ['plan', '예정'], ['done', '완료'], ['all', '모두']].map(function (s) { var n = s[0] === 'all' ? r.length : s[0] === 'todo' ? r.filter(function (x) { return x.s.k !== 'done' && x.s.k !== 'plan'; }).length : sum(s[0]).length; return '<button type="button" class="tg" data-act="st" data-v="' + s[0] + '" aria-pressed="' + (F.st === s[0]) + '">' + s[1] + ' ' + n + '</button>'; }).join('') + '</div>' +
      (function () { var n = H.contracts.filter(function (c) { return !signed(c); }).length; return n ? '<p class="c-sign">계약서 날인이 끝나지 않은 계약이 <b>' + n + '건</b> 있어요. <button type="button" class="mb" data-act="signList">보기</button></p>' : ''; })() +
      (!H.contracts.length ? '<div class="c-empty"><h2>첫 계약을 등록해 주세요</h2><p>계약금·중도금·잔금을 넣으면 발행할 때와 입금 기한을 알려 드려요.</p><a class="btn btn-p" href="#new">계약 등록</a></div>' : rows.length ? itemTable(rows, true) : '<p class="c-none">' + (F.st === 'todo' && !F.q && !F.kind && !F.mgr ? (F.day ? '이날 기준으로 챙길 것이 없어요.' : '지금 챙길 것이 없어요.') : '조건에 맞는 것이 없어요.') + '</p>');
  }
  function itemTable(rows, full) {
    return '<ul class="its' + (full ? '' : ' one') + '">' + rows.map(function (x) {
      var c = x.c, i = x.i, s = x.s, t = stText(c, i, s), lg = legal(c, i, s);
      return '<li class="it s-' + s.k + '"><div class="it-s"><b>' + t[0] + '</b><span>' + (s.k === 'done' ? '' : mdw(s.d)) + '</span>' + (t[1] ? '<small>' + t[1] + '</small>' : '') + '</div><div class="it-n">' +
        (full ? '<a href="#c/' + c.id + '">' + kindTag(c) + ' <b>' + esc(c.partner) + '</b> ' + esc(c.name) + '</a><p>' + esc(i.label) + (c.manager ? ' · 담당 ' + esc(who(c.manager)) : '') + '</p>' : '<b class="lb">' + esc(i.label) + '</b> <span class="mu">' + Math.round(i.supply / c.supply * 1e4) / 100 + '%</span><p>발행일 ' + dot(i.due) + ' · 발행 후 ' + i.pay_days + '일 안에 ' + word(c.kind, 'paid') + '</p>') +
        (lg ? '<p class="lg">' + lg + '</p>' : '') + (i.memo ? '<p class="mm">' + text(i.memo) + '</p>' : '') + '<button type="button" class="mb" data-act="memo" data-id="' + i.id + '">' + (i.memo ? '메모 고치기' : '메모 쓰기') + '</button></div>' + money(i.supply, i.vat) + '<div class="it-c">' + chk(c, i, 'invoice') + chk(c, i, 'paid') + '</div></li>'; }).join('') + '</ul>';
  }

  /* ───── 계약 목록 ───── */
  function listRows() {
    var q = F.q.trim().toLowerCase();
    return H.contracts.filter(function (c) { return (!F.sign || !signed(c)) && (!F.kind || c.kind === F.kind) && (!F.mgr || (F.mgr === '-' ? !c.manager : c.manager === F.mgr)) && (!q || (c.partner + ' ' + c.name).toLowerCase().indexOf(q) >= 0); });
  }
  function viewList() { page('list', '<h1 class="sr">계약</h1>' + filterBar('list') + '<div id="l-box"></div>'); bindFilter(listBox); listBox(); }
  function prog(c, k) { var n = c.items.filter(function (i) { return seen(i[k]); }).length; return n + '/' + c.items.length; }
  function listBox() {
    var L = listRows();
    $('#l-box').innerHTML = '<div class="c-more"><button type="button" class="tg" data-act="signOnly" aria-pressed="' + F.sign + '">계약서 날인이 안 끝난 것만</button></div>' + (L.length ? '<table class="tb"><thead><tr><th>계약</th><th>기간</th><th class="r">공급가액</th><th class="r">VAT</th><th class="r">VAT 포함</th><th>계약서</th><th>진행</th><th>담당자</th></tr></thead><tbody>' + L.map(function (c) {
      var late = c.items.filter(function (i) { return /^late/.test(stat(i).k); }).length, done = c.items.every(function (i) { return stat(i).k === 'done'; });
      return '<tr><td class="cnm">' + kindTag(c) + ' <a href="#c/' + c.id + '"><b>' + esc(c.partner) + '</b> ' + esc(c.name) + '</a></td><td data-l="기간">' + dot(c.start) + ' ~ ' + dot(c.end) + '</td><td class="r" data-l="공급가액">' + num(c.supply) + '</td><td class="r" data-l="VAT">' + num(c.vat) + '</td><td class="r" data-l="VAT 포함"><b>' + num(c.supply + c.vat) + '</b></td><td data-l="계약서">' + (signed(c) ? '완료' : '<b>' + signText(c) + '</b>') + '</td><td data-l="진행">' + (done ? '완료' : '계산서 ' + prog(c, 'invoice_on') + ', ' + word(c.kind, 'paid') + ' ' + prog(c, 'paid_on')) + (late ? '<br><span class="red">지연 ' + late + '건</span>' : '') + '</td><td data-l="담당자">' + (esc(who(c.manager)) || '<span class="mu">없음</span>') + '</td></tr>'; }).join('') + '</tbody></table>' : '<p class="c-none">' + (H.contracts.length ? '조건에 맞는 계약이 없어요.' : '아직 등록한 계약이 없어요.') + '</p>');
  }

  /* ───── 계약 상세 ───── */
  function byId(id) { return H.contracts.filter(function (c) { return c.id === id; })[0]; }
  function find(id) { return all().filter(function (x) { return x.i.id === id; })[0]; }
  function gone() { page('list', '<p class="c-none">계약을 찾지 못했어요. 지워졌을 수 있어요.</p>'); }
  function viewOne(id) {
    var c = byId(id); if (!c) return gone();
    var diffSum = c.supply - c.items.reduce(function (n, i) { return n + i.supply; }, 0);
    page('list', (F.day ? '<div class="c-asof one">' + dayNote() + '<button type="button" class="tg" data-act="dayNow">오늘로</button></div>' : '') + '<div class="o-h"><div><p>' + kindTag(c) + ' ' + esc(c.partner) + '</p><h1>' + esc(c.name) + '</h1></div><div class="o-b"><button class="btn btn-t" type="button" data-act="del" data-id="' + c.id + '">삭제</button><a class="btn btn-o" href="#edit/' + c.id + '">고치기</a></div></div>' +
      '<dl class="sum"><div><dt>공급가액 (VAT 별도)</dt><dd>' + won(c.supply) + '</dd></div><div><dt>VAT' + (c.no_vat ? ' (없음)' : '') + '</dt><dd>' + won(c.vat) + '</dd></div><div><dt>VAT 포함</dt><dd><b>' + won(c.supply + c.vat) + '</b></dd></div><div><dt>기간</dt><dd class="s">' + dot(c.start) + ' ~ ' + dot(c.end) + '</dd></div><div><dt>담당자</dt><dd class="s">' + (esc(who(c.manager)) || '없음 (모두에게 알림)') + '</dd></div></dl>' +
      (c.memo ? '<p class="o-m">' + text(c.memo) + '</p>' : '') + (diffSum ? '<p class="c-warn">회차를 모두 더하면 계약 금액보다 ' + won(Math.abs(diffSum)) + (diffSum > 0 ? ' 적어요.' : ' 많아요.') + '</p>' : '') +
      '<h2>계약서 <span class="n">' + signText(c) + '</span></h2><p class="hint">누가 먼저 찍든 상관없이, 날인이 된 쪽을 체크해 주세요.</p><div class="it-c sg">' + signChk(c, 'our') + signChk(c, 'their') + '</div>' +
      '<h2>회차</h2>' + itemTable(c.items.map(function (i) { return { c: c, i: i, s: stat(i) }; }), false) + '<h2>이력</h2><div id="o-log"><p class="hint">불러오는 중…</p></div>');
    logs($('#o-log'), id);
  }
  function logHtml(L, full) { return L.map(function (l) { return '<li><time>' + stamp(l.at) + '</time><div><b>' + esc(l.action) + '</b> <span class="mu">' + esc(l.who) + '</span>' + (full && l.contract ? '<p>' + (byId(l.contract_id) ? '<a href="#c/' + l.contract_id + '">' + esc(l.contract) + '</a>' : esc(l.contract)) + '</p>' : '') + (l.detail ? '<p class="dt">' + esc(l.detail) + '</p>' : '') + '</div></li>'; }).join(''); }
  async function logs(box, id) {
    var before = null;
    async function more() {
      var L; try { L = await rpc('ct_logs', { p_contract: id, p_before: before }); } catch (e) { box.innerHTML = '<p class="err">' + esc(e.message) + '</p>'; return; }
      if (before == null) box.innerHTML = L.length ? '<ul class="lg-l"></ul>' : '<p class="hint">아직 이력이 없어요.</p>';
      if (!L.length) return; $('.lg-l', box).insertAdjacentHTML('beforeend', logHtml(L, !id)); before = L[L.length - 1].id;
      var b = $('.lg-m', box); if (b) b.remove();
      if (L.length === 50) { box.insertAdjacentHTML('beforeend', '<button class="btn btn-o lg-m" type="button">이전 이력 더 보기</button>'); $('.lg-m', box).onclick = more; }
    }
    await more();
  }
  function viewLog() { page('log', '<h1 class="c-h1">이력</h1><p class="hint">등록, 수정, 체크, 취소가 모두 남아요. 누구도 고치거나 지울 수 없어요.</p><div id="g-log"><p class="hint">불러오는 중…</p></div>'); logs($('#g-log'), null); }

  /* ───── 등록·고치기 ───── */
  var E = null, uid = 0;
  function row(o) { return Object.assign({ u: ++uid, id: '', label: '', basis: 'date', due: '', supply: 0, pct: null, pay_days: 30, lock: false }, o); }
  // 비율(%): pct가 있으면 계약 금액이 바뀔 때 금액을 다시 계산하고, 금액을 직접 넣은 회차(pct 없음)는 금액을 그대로 둠
  function pctText(p) { return String(Math.round(p * 100) / 100); }
  function pctOf(i) { return i.pct != null ? i.pct : E.supply ? i.supply / E.supply * 100 : 0; }
  function calc() {
    var s = E.supply, L = E.items.filter(function (i) { return !i.lock && i.pct != null; }); if (!s || !L.length) return;
    L.forEach(function (i) { i.supply = Math.round(s * i.pct / 100); });
    // 비율을 모두 더해 100%면 원 단위 끝전은 마지막 회차에 맞춤
    if (Math.abs(E.items.reduce(function (n, i) { return n + pctOf(i); }, 0) - 100) < .005) L[L.length - 1].supply += s - E.items.reduce(function (n, i) { return n + i.supply; }, 0);
  }
  // 화면의 비율·금액 칸을 맞춤(지금 쓰고 있는 칸은 건드리지 않음)
  function syncItems() { E.items.forEach(function (i) { var b = $('.ei[data-u="' + i.u + '"]'), a = $('[data-f=supply]', b), p = $('[data-f=pct]', b), t = pctOf(i); if (a !== document.activeElement) a.value = i.supply ? num(i.supply) : ''; if (p !== document.activeElement) p.value = t ? pctText(t) : ''; }); }
  function viewForm(id) {
    var c = id ? byId(id) : null; if (id && !c) return gone();
    E = c ? { id: c.id, ver: c.ver, supply: c.supply, items: c.items.map(function (i) { return row({ id: i.id, label: i.label, basis: i.basis, due: i.due, supply: i.supply, pay_days: i.pay_days, lock: !!(i.invoice_on || i.paid_on) }); }) }
      : { id: null, ver: 0, supply: 0, items: [row({ label: '계약금', basis: 'start' }), row({ label: '잔금', basis: 'end' })] };
    var k = c ? c.kind : F.kind || 'sale', lock = E.items.some(function (i) { return i.lock; });
    page('form', '<h1 class="c-h1">' + (c ? '계약 고치기' : '계약 등록') + '</h1><form id="e-form" class="ef"><fieldset class="field"><legend>구분</legend><div class="e-k">' + [['sale', '매출', '우리가 받을 돈'], ['buy', '매입', '우리가 줄 돈']].map(function (x) { return '<label><input type="radio" name="e-kind" value="' + x[0] + '"' + (k === x[0] ? ' checked' : '') + (lock ? ' disabled' : '') + '><span><b>' + x[1] + '</b><small>' + x[2] + '</small></span></label>'; }).join('') + '</div></fieldset>' +
      '<div class="two"><div class="field"><label for="e-partner">거래처</label><input class="in" id="e-partner" maxlength="80" list="e-ps" value="' + esc(c ? c.partner : '') + '"><datalist id="e-ps">' + H.contracts.map(function (x) { return x.partner; }).filter(function (x, i, a) { return a.indexOf(x) === i; }).map(function (x) { return '<option value="' + esc(x) + '">'; }).join('') + '</datalist></div><div class="field"><label for="e-name">계약명</label><input class="in" id="e-name" maxlength="120" value="' + esc(c ? c.name : '') + '"></div></div>' +
      '<div class="two"><div class="field"><label for="e-start">개발 시작일</label><input class="in" type="date" id="e-start" value="' + (c ? c.start : '') + '"></div><div class="field"><label for="e-end">종료일</label><input class="in" type="date" id="e-end" value="' + (c ? c.end : '') + '"></div></div>' +
      '<div class="field"><label for="e-supply">계약 금액 (공급가액, VAT 별도)</label><div class="won"><input class="in" id="e-supply" inputmode="numeric" autocomplete="off" value="' + (c ? num(c.supply) : '') + '"><span>원</span></div><label class="cb"><input type="checkbox" id="e-novat"' + (c && c.no_vat ? ' checked' : '') + (lock ? ' disabled' : '') + '> 부가세 없는 계약 (면세·영세율)</label><dl class="sum sm" id="e-sum"></dl></div>' +
      '<fieldset class="field"><legend>발행 회차</legend><p class="hint">계산서를 주고받을 때마다 한 줄이에요. 발행일을 \'개발 시작일\'이나 \'종료일\'에 맞추면 계약 기간을 바꿀 때 같이 바뀌어요.</p><div class="e-q"><span>빠르게 채우기</span><button type="button" class="tg" data-act="tpl" data-v="2">계약금·잔금</button><button type="button" class="tg" data-act="tpl" data-v="3">계약금·중도금·잔금</button><button type="button" class="tg" data-act="tpl" data-v="m">매월 말일</button></div><div id="e-items"></div><button type="button" class="btn btn-o btn-sm" data-act="addItem">회차 추가</button><div id="e-chk" role="status"></div></fieldset>' +
      '<div class="two"><div class="field"><label for="e-mgr">담당자 <span class="n">(알림 메일을 받을 사람)</span></label><select class="in" id="e-mgr">' + opt([['', '없음 (권한 있는 모두에게)']].concat(H.people.map(function (p) { return [p.email, p.name + ' · ' + p.dept]; })), c ? c.manager : H.me.email) + '</select></div></div>' +
      '<div class="field"><label for="e-memo">계약 메모 <span class="n">(선택)</span></label><textarea class="in" id="e-memo" rows="3" maxlength="2000">' + esc(c ? c.memo : '') + '</textarea></div>' +
      '<div class="e-f"><p class="err" id="e-err" role="alert" hidden></p><a class="btn btn-t" href="#' + (c ? 'c/' + c.id : 'list') + '">취소</a><button class="btn btn-p" type="submit">' + (c ? '저장' : '계약 등록') + '</button></div></form>');
    // 고칠 때: 비율로 넣은 회차(원 단위까지 맞는 것)는 계약 금액을 바꾸면 같은 비율로 다시 계산
    if (c) E.items.forEach(function (i) { var p = Math.round(i.supply / E.supply * 1e4) / 100; if (!i.lock && Math.abs(E.supply * p / 100 - i.supply) <= E.items.length) i.pct = p; });
    formItems();
    var s = $('#e-supply'); s.oninput = function () { E.supply = readNum(s); calc(); syncItems(); formSum(); };
    $('#e-novat').onchange = formSum; $('#e-start').onchange = $('#e-end').onchange = formItems;
    $('#e-form').addEventListener('input', function () { dirty = true; });
  }
  // 숫자만 남기고 쉼표를 다시 찍음(커서 자리 유지)
  function readNum(el) {
    var tail = el.value.slice(el.selectionStart).replace(/\D/g, '').length, raw = el.value.replace(/\D/g, '').replace(/^0+(?=\d)/, '').slice(0, 14), v = raw ? num(raw) : ''; el.value = v;
    var p = v.length, n = tail; while (n > 0 && p > 0) { p--; if (/\d/.test(v[p])) n--; } try { el.setSelectionRange(p, p); } catch (e) {} return Number(raw || 0);
  }
  function dueOf(i) { return i.lock ? i.due : i.basis === 'start' ? $('#e-start').value : i.basis === 'end' ? $('#e-end').value : i.due; }
  function formItems() {
    $('#e-items').innerHTML = E.items.map(function (i, n) {
      var u = i.u, l = i.lock ? ' disabled' : '';
      return '<div class="ei" data-u="' + u + '"><div class="field"><label for="i-l' + u + '">회차 이름</label><input class="in" id="i-l' + u + '" data-f="label" maxlength="60" value="' + esc(i.label) + '"></div><div class="field"><label for="i-b' + u + '">발행일</label><div class="ei-d"><select class="in" id="i-b' + u + '" data-f="basis"' + l + '>' + opt([['start', '개발 시작일'], ['end', '종료일'], ['date', '직접 입력']], i.basis) + '</select><input class="in" type="date" aria-label="발행일 날짜" data-f="due" value="' + dueOf(i) + '"' + (i.lock || i.basis !== 'date' ? ' disabled' : '') + '></div></div>' +
        '<div class="field"><label for="i-s' + u + '">비율과 공급가액</label><div class="won"><input class="in pc" data-f="pct" inputmode="decimal" autocomplete="off" aria-label="' + esc(i.label || (n + 1) + '번째 회차') + ' 비율(%)" placeholder="0" value="' + (pctOf(i) ? pctText(pctOf(i)) : '') + '"' + l + '><span>%</span><input class="in" id="i-s' + u + '" data-f="supply" inputmode="numeric" autocomplete="off" value="' + (i.supply ? num(i.supply) : '') + '"' + l + '><span>원</span></div><small class="ei-v"></small></div><div class="field"><label for="i-p' + u + '">입금·지급 기한</label><div class="won p"><span>발행 후</span><input class="in" id="i-p' + u + '" data-f="pay_days" type="number" min="0" max="365" value="' + i.pay_days + '"><span>일</span></div></div>' +
        (i.lock ? '<p class="ei-k">체크한 회차예요. 금액이나 발행일을 바꾸려면 체크를 먼저 취소해 주세요.</p>' : '<button type="button" class="ei-x" data-act="rmItem" aria-label="' + esc(i.label || (n + 1) + '번째 회차') + ' 빼기"' + (E.items.length < 2 ? ' disabled' : '') + '>✕</button>') + '</div>'; }).join('');
    $$('.ei [data-f]').forEach(function (el) {
      var i = E.items.filter(function (x) { return x.u === +el.closest('.ei').dataset.u; })[0], f = el.dataset.f;
      el.addEventListener(f === 'basis' ? 'change' : 'input', function () {
        if (f === 'supply') { i.supply = readNum(el); i.pct = null; calc(); syncItems(); formSum(); } else if (f === 'pct') { var v = el.value.replace(/[^\d.]/g, '').replace(/^(\d*\.?\d{0,2}).*$/, '$1'); if (+v > 100) v = '100'; if (v !== el.value) el.value = v; i.pct = +v || 0; i.supply = 0; calc(); syncItems(); formSum(); } else if (f === 'pay_days') i.pay_days = el.value; else i[f] = el.value;
        if (f === 'basis') { i.due = dueOf(i) || i.due; formItems(); $('#i-b' + i.u).focus(); }
      });
    });
    formSum();
  }
  function formSum() {
    var nv = $('#e-novat').checked, vat = function (n) { return nv ? 0 : Math.floor(n / 10); }, s = E.supply, left = s - E.items.reduce(function (n, i) { return n + i.supply; }, 0);
    $('#e-sum').innerHTML = '<div><dt>VAT 별도</dt><dd>' + won(s) + '</dd></div><div><dt>VAT</dt><dd>' + won(vat(s)) + '</dd></div><div><dt>VAT 포함</dt><dd><b>' + won(s + vat(s)) + '</b></dd></div>';
    $$('.ei').forEach(function (el, n) { var i = E.items[n]; $('.ei-v', el).textContent = i.supply ? 'VAT ' + num(vat(i.supply)) + ', 합계 ' + won(i.supply + vat(i.supply)) : ''; });
    var tp = E.items.reduce(function (n, i) { return n + pctOf(i); }, 0);
    $('#e-chk').innerHTML = !s ? (tp ? '<p>비율 합계 ' + pctText(tp) + '%. 계약 금액을 넣으면 회차 금액이 계산돼요.</p>' : '') : left === 0 ? '<p class="okk">비율 합계 100%, 회차 합계가 계약 금액과 같아요.</p>' : '<p class="red">비율 합계 ' + pctText(tp) + '%, 회차 합계가 계약 금액보다 ' + won(Math.abs(left)) + (left > 0 ? ' 적어요.' : ' 많아요.') + '</p>' + (left > 0 ? '<button type="button" class="btn btn-o btn-sm" data-act="fill">남은 금액을 마지막 회차에 넣기</button>' : '');
  }
  async function saveForm(btn) {
    var er = $('#e-err'), bad = function (m, id) { er.textContent = m; er.hidden = false; if (id && $(id)) $(id).focus(); else er.scrollIntoView({ block: 'center' }); };
    er.hidden = true;
    var p = { kind: $('[name=e-kind]:checked').value, partner: $('#e-partner').value, name: $('#e-name').value, start: $('#e-start').value, end: $('#e-end').value, supply: E.supply, no_vat: $('#e-novat').checked, manager: $('#e-mgr').value, memo: $('#e-memo').value, ver: E.ver,
      items: E.items.map(function (i) { return { id: i.id, label: i.label, basis: i.basis, due: dueOf(i), supply: i.supply, pay_days: i.pay_days === '' ? 30 : +i.pay_days }; }) };
    if (!p.partner.trim()) return bad('거래처를 넣어 주세요.', '#e-partner'); if (!p.name.trim()) return bad('계약명을 넣어 주세요.', '#e-name');
    if (!p.start) return bad('개발 시작일을 넣어 주세요.', '#e-start'); if (!p.end) return bad('종료일을 넣어 주세요.', '#e-end'); if (p.end < p.start) return bad('종료일은 시작일보다 빠를 수 없어요.', '#e-end'); if (!p.supply) return bad('계약 금액을 넣어 주세요.', '#e-supply');
    for (var n = 0; n < E.items.length; n++) { var i = E.items[n]; if (!i.label.trim()) return bad((n + 1) + '번째 회차의 이름을 넣어 주세요.', '#i-l' + i.u); if (!p.items[n].due) return bad('\'' + i.label + '\'의 발행일을 넣어 주세요.', '#i-b' + i.u); if (!i.supply) return bad('\'' + i.label + '\'의 금액을 넣어 주세요.', '#i-s' + i.u); }
    var left = p.supply - p.items.reduce(function (a, x) { return a + x.supply; }, 0);
    if (left && !confirm('회차 합계가 계약 금액보다 ' + won(Math.abs(left)) + (left > 0 ? ' 적어요.' : ' 많아요.') + ' 그대로 저장할까요?')) return;
    var done = busy(btn, '저장하는 중'), id;
    try { id = await rpc('ct_save', { p_id: E.id, p: p }); } catch (e) { done(); return bad(e.message); }
    dirty = false; toast(E.id ? '계약을 고쳤어요.' : '계약을 등록했어요.'); await refresh(); location.hash = '#c/' + id;
  }

  /* ───── 접근 권한 ───── */
  var AC = [];
  async function viewAccess() {
    page('access', '<h1 class="c-h1">접근 권한</h1><p class="hint">여기에서 켠 사람만 계약 내용을 보고 체크할 수 있어요. 켜지 않은 직원이 주소를 알고 들어와도 \'페이지를 찾을 수 없어요\'로 보여요. 포털 관리자도 본인을 켜야 내용이 보여요. 켜고 끈 기록은 이력에 남아요.</p><p class="hint">휴대폰을 바꾸거나 잃어버린 사람은 <b>OTP 초기화</b>를 눌러 주세요. 다음에 들어올 때 새로 등록해요.</p>' +
      (H.allowed ? '<div class="a-mail"><p><b>알림 메일</b><br>평일 오전 8시 30분에 늦어진 건과 곧 챙길 건을 담당자에게 보내요.</p><button class="btn btn-o btn-sm" type="button" data-act="test">나에게 시험 메일 보내기</button></div>' : '') + '<label class="sr" for="a-q">직원 찾기</label><input class="in" id="a-q" type="search" placeholder="이름·부서로 찾기"><div id="a-box"><p class="hint">불러오는 중…</p></div>');
    try { AC = await rpc('ct_admin_access'); } catch (e) { $('#a-box').innerHTML = '<p class="err">' + esc(e.message) + '</p>'; return; }
    $('#a-q').oninput = accBox; accBox();
  }
  function accBox() {
    var q = $('#a-q').value.trim().toLowerCase(), f = function (on) { return AC.filter(function (m) { return m.on === on && (!q || (m.name + ' ' + m.dept + ' ' + m.email).toLowerCase().indexOf(q) >= 0); }); };
    var h = function (t, L) { return '<h2>' + t + ' <span class="n">' + L.length + '명</span></h2>' + (L.length ? '<ul class="ac">' + L.map(function (m) { return '<li><div><b>' + esc(m.name) + (m.email === H.me.email ? ' (나)' : '') + '</b><span>' + esc(m.dept) + (m.role === 'admin' ? ' · 포털 관리자' : '') + (m.otp ? ' · OTP 등록됨' : m.on ? ' · OTP 등록 전' : '') + '</span></div><span class="ac-b">' + (m.otp ? '<button type="button" class="btn btn-t btn-sm" data-act="otpReset" data-e="' + esc(m.email) + '">OTP 초기화</button>' : '') + '<button type="button" class="btn ' + (m.on ? 'btn-t' : 'btn-o') + ' btn-sm" data-act="acc" data-e="' + esc(m.email) + '" data-v="' + (m.on ? '' : 1) + '">' + (m.on ? '권한 빼기' : '권한 주기') + '</button></span></li>'; }).join('') + '</ul>' : '<p class="hint">없어요.</p>'); };
    $('#a-box').innerHTML = h('볼 수 있는 사람', f(true)) + h('볼 수 없는 사람', f(false));
  }

  /* ───── 엑셀(CSV) ───── */
  function csv(v) {
    var rows = v === 'list' ? [] : todoRows(base()); if (v === 'list') listRows().forEach(function (c) { c.items.forEach(function (i) { rows.push({ c: c, i: i, s: stat(i) }); }); });
    var out = [['구분', '거래처', '계약명', '계약 시작일', '계약 종료일', '계약 공급가액', '담당자', '계약서', '우리 날인일', '상대방 날인일', '회차', '발행 예정일', '비율(%)', '공급가액', 'VAT', 'VAT 포함', '상태(' + base0() + ' 기준)', '계산서 날짜', '계산서 체크한 사람', '입금·지급 기한', '입금·지급 날짜', '입금·지급 체크한 사람', '메모']];
    rows.forEach(function (x) { var c = x.c, i = x.i; out.push([c.kind === 'sale' ? '매출' : '매입', c.partner, c.name, c.start, c.end, c.supply, who(c.manager), signText(c), seen(c.our_on), seen(c.their_on), i.label, i.due, Math.round(i.supply / c.supply * 1e4) / 100, i.supply, i.vat, i.supply + i.vat, stText(c, i, x.s)[0], seen(i.invoice_on), seen(i.invoice_on) ? who(i.invoice_by) : '', seen(i.invoice_on) ? add(i.invoice_on, i.pay_days) : '', seen(i.paid_on), seen(i.paid_on) ? who(i.paid_by) : '', i.memo]); });
    var t = '\ufeff' + out.map(function (r) { return r.map(function (v) { v = String(v == null ? '' : v); if (/^[=+\-@\t]/.test(v)) v = "'" + v; return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(','); }).join('\r\n');
    var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([t], { type: 'text/csv;charset=utf-8' })); a.download = '계약 계산서 현황 ' + base0() + '.csv'; document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  /* ───── 동작 ───── */
  function sumLine(x) { return '<p class="dr-c">' + kindTag(x.c) + ' <b>' + esc(x.c.partner) + '</b> ' + esc(x.c.name) + '<br>' + esc(x.i.label) + ' · VAT 포함 <b>' + won(x.i.supply + x.i.vat) + '</b></p>'; }
  async function doing(el, label, fn, args, msg) {
    var done = busy(el, label), er = $('#d-err');
    try { await rpc(fn, args); } catch (e) { done(); if (er) { er.textContent = e.message; er.hidden = false; } else toast(e.message, true); return false; }
    closeDrawer(true); toast(msg); await refresh(); route(true); return true;
  }
  var ERR = '<p class="err" id="d-err" role="alert" hidden></p>';
  Object.assign(acts, {
    menu: function () { var m = $('#v-menu'); m.hidden = !m.hidden; $('#v-av').setAttribute('aria-expanded', String(!m.hidden)); }, logout: async function () { try { await sb.auth.signOut(); } catch (e) {} location.href = '../'; }, close: function () { closeDrawer(); },
    dayGo: function (el) { setDay(add(base0(), +el.dataset.v)); }, dayEnd: function () { setDay(add(monthOf(base0()) + '-01', -1)); }, dayNow: function () { F.day = ''; route(true); },
    kind: function (el) { F.kind = el.dataset.v; route(true); var b = $('[data-act=kind][data-v="' + F.kind + '"]'); if (b) b.focus(); }, st: function (el) { var v = el.dataset.v; F.st = F.st === v ? 'todo' : v; todoBox(); var b = $('[data-act=st][data-v="' + v + '"]'); if (b) b.focus(); }, csv: function (el) { csv(el.dataset.v); },
    ck: function (el) { var x = find(el.dataset.id), w = el.dataset.w; drawer(word(x.c.kind, w) + ' 체크', sumLine(x) + '<div class="field"><label for="d-on">' + (w === 'invoice' ? '계산서 날짜' : word(x.c.kind, w) + '된 날짜') + '</label><input class="in" type="date" id="d-on" max="' + H.today + '" value="' + (F.day && F.day < H.today ? F.day : H.today) + '"></div>' + (w === 'invoice' ? '<p class="hint">이 날짜부터 ' + x.i.pay_days + '일 안에 ' + word(x.c.kind, 'paid') + '되지 않으면 지연으로 알려요.</p>' : '') + ERR, '<button class="btn btn-t" type="button" data-act="close">닫기</button><button class="btn btn-p" type="button" data-act="ckGo" data-id="' + x.i.id + '" data-w="' + w + '">체크하기</button>'); $('[data-act=ckGo]').focus(); },
    ckGo: function (el) { var x = find(el.dataset.id), w = el.dataset.w; return doing(el, '저장하는 중', 'ct_check', { p_item: x.i.id, p_what: w, p_on: $('#d-on').value || null }, word(x.c.kind, w) + ' 체크를 저장했어요.'); },
    un: function (el) { var x = find(el.dataset.id), w = el.dataset.w, on = w === 'invoice' ? x.i.invoice_on : x.i.paid_on, by = w === 'invoice' ? x.i.invoice_by : x.i.paid_by; drawer(word(x.c.kind, w) + ' 체크 취소', sumLine(x) + '<p>' + mdw(on) + ' 날짜로 ' + esc(who(by)) + '님이 체크했어요.</p><div class="field"><label for="d-why">취소하는 이유</label><textarea class="in" id="d-why" rows="3" maxlength="500" placeholder="예: 다른 계약과 착각했어요" autofocus></textarea></div><p class="hint">이유와 함께 이력에 남아요.</p>' + ERR, '<button class="btn btn-t" type="button" data-act="close">닫기</button><button class="btn btn-danger" type="button" data-act="unGo" data-id="' + x.i.id + '" data-w="' + w + '">체크 취소하기</button>'); },
    unGo: function (el) { return doing(el, '취소하는 중', 'ct_uncheck', { p_item: el.dataset.id, p_what: el.dataset.w, p_reason: $('#d-why').value }, '체크를 취소했어요.'); },
    sign: function (el) { var c = byId(el.dataset.id), s = el.dataset.s; drawer('계약서 ' + sideWord(s) + ' 체크', '<p class="dr-c">' + kindTag(c) + ' <b>' + esc(c.partner) + '</b> ' + esc(c.name) + '</p><div class="field"><label for="d-on">날인한 날짜</label><input class="in" type="date" id="d-on" max="' + H.today + '" value="' + (F.day && F.day < H.today ? F.day : H.today) + '"></div>' + (s === 'their' ? '<p class="hint">날인된 계약서를 받은 날짜로 넣어도 돼요.</p>' : '') + ERR, '<button class="btn btn-t" type="button" data-act="close">닫기</button><button class="btn btn-p" type="button" data-act="signGo" data-id="' + c.id + '" data-s="' + s + '">체크하기</button>'); $('[data-act=signGo]').focus(); },
    signGo: function (el) { if (!$('#d-on').value) { $('#d-err').textContent = '날짜를 골라 주세요.'; $('#d-err').hidden = false; return; } return doing(el, '저장하는 중', 'ct_sign', { p_contract: el.dataset.id, p_side: el.dataset.s, p_on: $('#d-on').value }, sideWord(el.dataset.s) + ' 체크를 저장했어요.'); },
    unsign: function (el) { var c = byId(el.dataset.id), s = el.dataset.s; drawer(sideWord(s) + ' 체크 취소', '<p class="dr-c">' + kindTag(c) + ' <b>' + esc(c.partner) + '</b> ' + esc(c.name) + '</p><p>' + mdw(c[s + '_on']) + ' 날짜로 ' + esc(who(c[s + '_by'])) + '님이 체크했어요.</p><div class="field"><label for="d-why">취소하는 이유</label><textarea class="in" id="d-why" rows="3" maxlength="500" autofocus></textarea></div><p class="hint">이유와 함께 이력에 남아요.</p>' + ERR, '<button class="btn btn-t" type="button" data-act="close">닫기</button><button class="btn btn-danger" type="button" data-act="unsignGo" data-id="' + c.id + '" data-s="' + s + '">체크 취소하기</button>'); },
    unsignGo: function (el) { return doing(el, '취소하는 중', 'ct_sign', { p_contract: el.dataset.id, p_side: el.dataset.s, p_on: null, p_reason: $('#d-why').value }, '체크를 취소했어요.'); },
    signOnly: function () { F.sign = !F.sign; listBox(); $('[data-act=signOnly]').focus(); }, signList: function () { F.sign = true; F.kind = F.mgr = F.q = ''; location.hash = '#list'; },
    memo: function (el) { var x = find(el.dataset.id); drawer('메모', sumLine(x) + '<div class="field"><label for="d-memo">메모</label><textarea class="in" id="d-memo" rows="5" maxlength="1000" placeholder="예: 고객사 요청으로 다음 달에 발행하기로 함" autofocus>' + esc(x.i.memo) + '</textarea></div>' + ERR, '<button class="btn btn-t" type="button" data-act="close">닫기</button><button class="btn btn-p" type="button" data-act="memoGo" data-id="' + x.i.id + '">저장</button>'); },
    memoGo: function (el) { return doing(el, '저장하는 중', 'ct_memo', { p_item: el.dataset.id, p_memo: $('#d-memo').value }, '메모를 저장했어요.'); },
    del: function (el) { var c = byId(el.dataset.id); drawer('계약 삭제', '<p><b>' + esc(c.partner) + '</b> ' + esc(c.name) + '</p><p>계약과 회차가 화면에서 모두 사라져요. 이력은 남아요.</p><div class="field"><label for="d-why">지우는 이유</label><textarea class="in" id="d-why" rows="3" maxlength="500" autofocus></textarea></div>' + ERR, '<button class="btn btn-t" type="button" data-act="close">닫기</button><button class="btn btn-danger" type="button" data-act="delGo" data-id="' + c.id + '">계약 삭제하기</button>'); },
    delGo: async function (el) { var done = busy(el, '지우는 중'); try { await rpc('ct_delete', { p_id: el.dataset.id, p_reason: $('#d-why').value }); } catch (e) { done(); $('#d-err').textContent = e.message; $('#d-err').hidden = false; return; } closeDrawer(true); toast('계약을 지웠어요.'); await refresh(); location.hash = '#list'; },
    addItem: function () { E.items.push(row({})); dirty = true; formItems(); $('#i-l' + E.items[E.items.length - 1].u).focus(); },
    rmItem: function (el) { var u = +el.closest('.ei').dataset.u; E.items = E.items.filter(function (i) { return i.u !== u; }); dirty = true; formItems(); },
    fill: function () { var L = E.items.filter(function (i) { return !i.lock; }), l = L[L.length - 1]; if (!l) return; l.supply += E.supply - E.items.reduce(function (n, i) { return n + i.supply; }, 0); var q = l.supply / E.supply * 100, q2 = Math.round(q * 100) / 100; l.pct = Math.abs(q - q2) * E.supply / 100 <= E.items.length ? q2 : q; calc(); dirty = true; formItems(); },
    tpl: function (el) {
      var keep = E.items.filter(function (i) { return i.lock; }), v = el.dataset.v, s = E.supply - keep.reduce(function (n, i) { return n + i.supply; }, 0), L;
      if (v === 'm') {
        var a = $('#e-start').value, b = $('#e-end').value; if (!a || !b || b < a) { toast('개발 시작일과 종료일을 먼저 넣어 주세요.', true); return; }
        L = []; for (var m = monthOf(a); m <= monthOf(b) && L.length < 120; m = addMonth(m, 1)) L.push(row({ label: +m.slice(0, 4) + '년 ' + +m.slice(5) + '월분', due: monthEnd(m) }));
        var used = keep.map(function (i) { return i.label; }); L = L.filter(function (i) { return used.indexOf(i.label) < 0; });
      } else L = v === '3' ? [row({ label: '계약금', basis: 'start' }), row({ label: '중도금' }), row({ label: '잔금', basis: 'end' })] : [row({ label: '계약금', basis: 'start' }), row({ label: '잔금', basis: 'end' })];
      if (E.items.some(function (i) { return !i.lock && (i.supply || i.pct); }) && !confirm('넣어 둔 회차를 새로 채울까요?')) return;
      // 처음 채우는 비율일 뿐이고, 회차마다 고칠 수 있음. 체크한 회차가 있으면 남은 몫을 나눔
      var w = v === '3' ? [30, 40, 30] : L.map(function () { return 100 / L.length; }), rest = E.supply ? Math.max(0, s / E.supply) : 1; L.forEach(function (i, n) { i.pct = w[n] * rest; });
      E.items = keep.concat(L); calc(); dirty = true; formItems();
    },
    acc: async function (el) { var m = AC.filter(function (x) { return x.email === el.dataset.e; })[0], on = !!el.dataset.v; if (!on && !confirm(m.name + '님의 권한을 뺄까요? 바로 볼 수 없게 돼요.')) return; var done = busy(el, '바꾸는 중'); try { await rpc('ct_admin_set', { p_email: m.email, p_on: on }); } catch (e) { done(); return toast(e.message, true); } m.on = on; toast(m.name + '님' + (on ? '에게 권한을 줬어요.' : '의 권한을 뺐어요.')); if (m.email === H.me.email) { await refresh(); route(true); } else accBox(); },
    lock: async function () { if (dirty && !confirm('저장하지 않은 내용이 있어요. 그냥 잠글까요?')) return; dirty = false; try { await call('ct_otp_lock'); } catch (e) { return toast(e.message, true); } await refresh(); route(); },
    otpCopy: async function (el) { try { await navigator.clipboard.writeText(el.dataset.v); toast('키를 복사했어요. 인증 앱에 붙여 넣으세요.'); } catch (e) { toast('복사하지 못했어요. 키를 직접 넣어 주세요.', true); } },
    otpReset: async function (el) { var m = AC.filter(function (x) { return x.email === el.dataset.e; })[0]; if (!confirm(m.name + '님의 OTP를 초기화할까요? 다음에 들어올 때 새로 등록해야 해요.' + (m.email === H.me.email ? ' 지금 이 화면도 바로 잠겨요.' : ''))) return; var done = busy(el, '지우는 중'); try { await rpc('ct_admin_otp_reset', { p_email: m.email }); } catch (e) { done(); return toast(e.message, true); } toast(m.name + '님의 OTP를 초기화했어요.'); if (m.email === H.me.email) { await refresh(); route(); } else viewAccess(); },
    test: async function (el) { var done = busy(el, '보내는 중'); try { await mailFn('test'); toast('시험 메일을 보냈어요. 메일함을 확인해 주세요.'); } catch (e) { toast(e.message, true); } done(); }
  });
  document.addEventListener('click', function (e) {
    var m = $('#v-menu'); if (m && !m.hidden && !e.target.closest('.me')) { m.hidden = true; $('#v-av').setAttribute('aria-expanded', 'false'); }
    var el = e.target.closest('[data-act]'); if (!el || el.disabled || !acts[el.dataset.act]) return; e.preventDefault(); acts[el.dataset.act](el);
  });
  document.addEventListener('submit', function (e) { if (e.target.id === 'e-form') { e.preventDefault(); saveForm($('[type=submit]', e.target)); } });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') closeDrawer();
    if (e.key === 'Enter' && e.target.id === 'd-on') { e.preventDefault(); $('[data-act=ckGo],[data-act=signGo]').click(); }
    if (e.key === 'Tab') { var box = $('#v-drw'); if (!box) return; var f = $$('button:not([disabled]),input:not([disabled]),select,textarea,a[href]', box); if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); } }
  });
  window.addEventListener('beforeunload', function (e) { if (dirty) { e.preventDefault(); e.returnValue = ''; } });

  /* ───── 시작 ───── */
  async function refresh() { try { H = await rpc('ct_home'); } catch (e) { if (e.code === 'P0001') { H = null; dirty = false; fatal('페이지를 찾을 수 없어요', '주소를 다시 확인해 주세요.'); } else toast(e.message, true); } }
  var lastHash = '';
  function route(same) {
    if (!H) return;
    if (dirty && location.hash !== lastHash) { if (!confirm('저장하지 않은 내용이 있어요. 그냥 나갈까요?')) { history.replaceState(null, '', lastHash || '#todo'); return; } }
    dirty = false; lastHash = location.hash; closeDrawer(true); var y = window.scrollY, h = location.hash.slice(1).split('/');
    if (H.otp) { document.title = 'OTP 확인 · 엔투소프트 통합 포털'; viewOtp(); window.scrollTo(0, 0); return; }
    document.title = '계약·계산서 · 엔투소프트 통합 포털';
    if (!H.allowed) viewAccess(); else if (h[0] === 'access' && H.admin) viewAccess(); else if (h[0] === 'list') viewList(); else if (h[0] === 'log') viewLog(); else if (h[0] === 'c') viewOne(h[1]); else if (h[0] === 'new') viewForm(null); else if (h[0] === 'edit') viewForm(h[1]); else viewTodo();
    window.scrollTo(0, same === true ? y : 0);
  }
  function toLogin() {
    var last = 0; try { last = Number(sessionStorage.getItem(SSO_KEY)) || 0; } catch (e) {}
    if (Date.now() - last < 15000) return fatal('로그인이 필요해요', '포털에서 로그인한 뒤 다시 열어 주세요.');
    try { sessionStorage.setItem(SSO_KEY, String(Date.now())); } catch (e) {}
    location.replace('../?next=' + encodeURIComponent(location.href));
  }
  // 페이지를 닫거나 새로고침하거나 다른 곳으로 가면 DB 쪽도 바로 잠금. 뒤로 가기로 되살아난 화면은 처음부터 다시
  var token = '';
  window.addEventListener('pagehide', function () {
    if (!token || !H || H.otp) return;
    try { fetch(C.SUPABASE_URL.replace(/\/$/, '') + '/rest/v1/rpc/ct_otp_lock', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json', apikey: C.SUPABASE_KEY, Authorization: 'Bearer ' + token }, body: '{}' }).catch(function () {}); } catch (e) {}
  });
  window.addEventListener('pageshow', function (e) { if (e.persisted) location.reload(); });
  async function boot() {
    if (!window.supabase || !C.SUPABASE_URL || !C.SUPABASE_KEY) return fatal('설정을 읽지 못했어요', '포털 설정(config.js)을 읽지 못했어요. 포털 관리자에게 알려 주세요.');
    sb = window.supabase.createClient(C.SUPABASE_URL, C.SUPABASE_KEY, { auth: { storage: authStorage, persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } });
    var s = null; try { s = (await sb.auth.getSession()).data.session; } catch (e) {}
    if (!s) return toLogin();
    token = s.access_token; sb.auth.onAuthStateChange(function (_, n) { token = n ? n.access_token : ''; });
    // 들어올 때마다 OTP를 새로 확인: 먼저 잠그고 시작
    try { try { await call('ct_otp_lock'); } catch (e) { if (e.code !== 'PGRST202') throw e; } H = await rpc('ct_home'); try { sessionStorage.removeItem(SSO_KEY); } catch (e) {} }
    catch (e) {
      if (e.code === 'P0001') return fatal('페이지를 찾을 수 없어요', '주소를 다시 확인해 주세요.');
      if (e.code === 'PGRST202' || e.code === '42883') return fatal('준비 중이에요', '아직 설치가 끝나지 않았어요. 포털 관리자에게 알려 주세요.');
      if (e.status === 401 || /^PGRST30/.test(e.code || '') || /JWT/i.test(e.message)) return toLogin();
      return fatal('불러오지 못했어요', e.message);
    }
    window.addEventListener('hashchange', route); route();
  }
  boot();
})();
