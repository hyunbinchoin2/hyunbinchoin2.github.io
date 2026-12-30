/* 로그인은 그날 자정(한국 시간)까지만. 포털과 포털 안의 모든 페이지(config.js 바로 다음)에서 불러옵니다.
   - 로그인 토큰을 처음 본 날짜를 토큰과 같은 저장소에 적어 두고, 날짜가 바뀌면 토큰을 지웁니다.
   - 창을 열어 둔 채 자정이 지나면 새로고침해서 로그인 화면으로 보냅니다.
   - 같은 주소를 쓰는 다른 사이트(아카이브 등)의 로그인은 건드리지 않습니다. */
(function () {
  'use strict';
  var C = window.PORTAL_CONFIG || {}, ref = '';
  try { ref = new URL(C.SUPABASE_URL).hostname.split('.')[0]; } catch (e) {}
  if (!ref) return;
  var TOKEN = 'sb-' + ref + '-auth-token', DAY = 'n2portal:day', seen = '', told = false;
  function today() { return new Date(Date.now() + 9 * 36e5).toISOString().slice(0, 10); }
  function check() {
    var t = today(), has = false, out = false;
    ['localStorage', 'sessionStorage'].forEach(function (n) {
      try {
        var st = window[n];
        if (st.getItem(TOKEN) === null) { st.removeItem(DAY); return; }
        var d = st.getItem(DAY);
        if (!d) { st.setItem(DAY, t); has = true; }
        else if (d === t) has = true;
        else { st.removeItem(TOKEN); st.removeItem(DAY); out = true; }
      } catch (e) {}
    });
    var over = !has && (out || (seen && seen !== t));   // 다른 탭이 먼저 지운 경우도 포함
    if (has) seen = t;
    return over;
  }
  check();   // 페이지가 로그인 정보를 읽기 전에 먼저
  function live() { if (check() && !told) { told = true; location.reload(); } }
  setInterval(live, 20000);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) live(); });
  window.addEventListener('pageshow', live);
})();
