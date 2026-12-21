// =========================================================================
// site-icon: 관리 콘솔의 '사이트 아이콘' 찾기 (Supabase Edge Function)
//
//   POST {url}  →  { ok: true, data: 'data:image/...;base64,...', from: '아이콘 주소' }
//                  또는 { ok: false, error: '못 찾은 이유' }
//
// - 서비스 담당자와 관리자만 쓸 수 있습니다(DB 함수 is_manager로 확인).
// - 서비스 첫 화면 HTML에서 <link rel="icon">, apple-touch-icon 등을 읽어 가장 알맞은 크기를 고르고,
//   없으면 /favicon.ico를 받습니다. 받은 그림은 저장하지 않고 돌려주기만 합니다.
//   (화면이 128px PNG로 바꿔 services.icon에 저장합니다.)
// - 사내망(사설 IP)으로 연결되는 주소는 열지 않습니다. 첫 화면 1.5MB, 그림 1MB까지만 받습니다.
// - 서울 지역에서 실행되도록 부릅니다(x-region: ap-northeast-2). 해외 접속을 막은 국내 사이트 대비.
//
// 설정(Secrets): 따로 넣을 것이 없습니다. SUPABASE_URL, SUPABASE_ANON_KEY는 Supabase가 넣어 줍니다.
//   PORTAL_ORIGINS(선택): 화면 주소(쉼표로 여러 개). 비우면 모든 주소에서 부를 수 있습니다(로그인은 필요).
// 배포: 이름 site-icon, 설정은 기본값 그대로(Verify JWT 켜 둔 채) 배포하면 됩니다.
// =========================================================================

export interface Deps {
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  resolve: (host: string) => Promise<string[] | null>;   // null: 조회할 수 없음(건너뜀), []: 없는 주소
  isManager: (auth: string) => Promise<boolean | null>;   // null: 로그인 확인 실패
  env: (k: string) => string | undefined;
}

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 N2SOFT-Portal-Icon/1.0';
const PAGE_MAX = 1_500_000, IMG_MAX = 1_000_000, HOPS = 5, TIMEOUT = 8000;

class Why extends Error {}   // 사람에게 그대로 보여 줄 이유

function isPrivateIp(ip: string) {
  if (/^\d+\.\d+\.\d+\.\d+$/.test(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v = ip.toLowerCase().replace(/^\[|\]$/g, '');
  return v === '::1' || v === '::' || /^f[cd]/.test(v) || /^fe[89ab]/.test(v) || /^::ffff:(10|127|192\.168|169\.254|172\.(1[6-9]|2\d|3[01]))\./.test(v);
}

async function checkHost(u: URL, d: Deps) {
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Why('http/https 주소만 열 수 있습니다.');
  if (u.username || u.password) throw new Why('주소에 계정 정보가 들어 있어 열지 않습니다.');
  const port = u.port ? Number(u.port) : 0;
  if (port && port !== 80 && port !== 443 && port < 1024) throw new Why('열 수 없는 포트입니다.');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (/^[\d.]+$/.test(host) || host.includes(':')) {
    if (isPrivateIp(host)) throw new Why('사내망(내부 주소)이라 서버에서 열 수 없습니다.');
    return;
  }
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) throw new Why('사내망(내부 주소)이라 서버에서 열 수 없습니다.');
  const ips = await d.resolve(host);
  if (ips && !ips.length) throw new Why('주소를 찾을 수 없습니다. 사내에서만 쓰는 주소일 수 있습니다.');
  if (ips && ips.some(isPrivateIp)) throw new Why('사내망(내부 주소)으로 연결되는 주소라 서버에서 열 수 없습니다.');
}

function netWhy(e: unknown): Why {
  if (e instanceof Why) return e;
  const m = String((e as Error)?.message || e);
  if (/abort|timed? ?out|timeout/i.test(m)) return new Why('사이트가 제때 응답하지 않았습니다.');
  if (/certificate|cert|tls|ssl/i.test(m)) return new Why('사이트 인증서 문제로 열지 못했습니다.');
  if (/dns|lookup|resolve|not known|ENOTFOUND/i.test(m)) return new Why('주소를 찾을 수 없습니다. 사내에서만 쓰는 주소일 수 있습니다.');
  return new Why('사이트에 접속하지 못했습니다. 사내망 전용이거나 외부 접속을 막아 둔 사이트일 수 있습니다.');
}

async function readMax(res: Response, max: number, truncate: boolean): Promise<Uint8Array> {
  if (!res.body) return new Uint8Array(0);
  const rd = res.body.getReader(), parts: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await rd.read();
    if (done) break;
    parts.push(value); n += value.length;
    if (n > max) {
      try { await rd.cancel(); } catch (_) { /* 무시 */ }
      if (!truncate) throw new Why('그림이 너무 큽니다.');
      break;
    }
  }
  const out = new Uint8Array(Math.min(n, max)); let o = 0;
  for (const p of parts) { const take = Math.min(p.length, out.length - o); out.set(p.subarray(0, take), o); o += take; if (o >= out.length) break; }
  return out;
}

// 다른 주소로 넘기기(3xx)는 한 단계씩 따라가며, 단계마다 내부 주소인지 다시 확인합니다.
async function get(url: string, accept: string, max: number, truncate: boolean, d: Deps) {
  let u = new URL(url);
  for (let hop = 0; hop <= HOPS; hop++) {
    await checkHost(u, d);
    let res: Response;
    try {
      res = await d.fetch(u.href, { redirect: 'manual', headers: { 'user-agent': UA, accept, 'accept-language': 'ko-KR,ko;q=0.9,en;q=0.5' }, signal: AbortSignal.timeout(TIMEOUT) });
    } catch (e) { throw netWhy(e); }
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      try { await res.body?.cancel(); } catch (_) { /* 무시 */ }
      u = new URL(res.headers.get('location')!, u);
      continue;
    }
    if (!res.ok) { try { await res.body?.cancel(); } catch (_) { /* 무시 */ } throw new Why('사이트가 열리지 않았습니다(HTTP ' + res.status + ').'); }
    let bytes: Uint8Array;
    try { bytes = await readMax(res, max, truncate); } catch (e) { throw netWhy(e); }
    return { url: u.href, type: (res.headers.get('content-type') || '').toLowerCase(), bytes };
  }
  throw new Why('다른 주소로 너무 여러 번 넘어갑니다.');
}

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'", '#x2f': '/', '#47': '/' };
function unent(s: string) { return s.replace(/&(amp|lt|gt|quot|apos|#39|#x2f|#47);/gi, (_, k) => ENT[k.toLowerCase()] ?? _); }
function attrs(tag: string) {
  const a: Record<string, string> = {};
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*(?:=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
  let m: RegExpExecArray | null;
  const body = tag.replace(/^<\s*[a-zA-Z]+/, '').replace(/\/?>$/, '');
  while ((m = re.exec(body))) a[m[1].toLowerCase()] = unent(m[3] ?? m[4] ?? m[5] ?? '');
  return a;
}

export interface Cand { url: string; size: number; kind: 'apple' | 'icon' | 'tile' | 'fallback'; q: number }
function quality(size: number, kind: Cand['kind']) {
  if (kind === 'fallback') return 0.3;
  if (size >= 64) return 2 - Math.abs(Math.log2(size / 160)) * 0.5;   // 160px 근처가 가장 좋음
  return 0.35 + size / 128;
}
// 첫 화면 HTML에서 아이콘 후보를 모읍니다.
export function parseIcons(html: string, pageUrl: string): Cand[] {
  const head = html.slice(0, 400_000).replace(/<!--[\s\S]*?-->/g, '');
  let base = pageUrl;
  const bm = /<base\b[^>]*>/i.exec(head);
  if (bm) { const h = attrs(bm[0]).href; if (h) { try { base = new URL(h, pageUrl).href; } catch (_) { /* 무시 */ } } }
  const out: Cand[] = [], seen = new Set<string>();
  const add = (href: string, size: number, kind: Cand['kind']) => {
    href = href.trim(); if (!href) return;
    let u: string;
    try { u = /^data:/i.test(href) ? href : new URL(href, base).href; } catch (_) { return; }
    if (!/^(https?:|data:image\/)/i.test(u) || seen.has(u)) return;
    seen.add(u); out.push({ url: u, size, kind, q: quality(size, kind) });
  };
  for (const m of head.matchAll(/<link\b[^>]*>/gi)) {
    const a = attrs(m[0]), rel = (a.rel || '').toLowerCase().split(/\s+/);
    const href = a.href || '';
    const sizes = (a.sizes || '').toLowerCase();
    const svg = /\.svg(\?|#|$)/i.test(href) || /svg/i.test(a.type || '');
    let size = 0;
    if (sizes === 'any') size = 256;
    else for (const s of sizes.split(/\s+/)) { const mm = /^(\d+)x(\d+)$/.exec(s); if (mm) size = Math.max(size, Math.min(+mm[1], +mm[2])); }
    if (rel.includes('apple-touch-icon') || rel.includes('apple-touch-icon-precomposed')) add(href, size || 180, 'apple');
    else if (rel.includes('icon')) add(href, size || (svg ? 256 : 32), 'icon');
  }
  for (const m of head.matchAll(/<meta\b[^>]*>/gi)) {
    const a = attrs(m[0]);
    if ((a.name || '').toLowerCase() === 'msapplication-tileimage' && a.content) add(a.content, 144, 'tile');
  }
  return out;
}
// 첫 화면이 바로 다른 주소로 넘기는 경우(meta refresh, location.href=…)
export function nextPage(html: string, pageUrl: string): string | null {
  const head = html.slice(0, 200_000);
  for (const m of head.matchAll(/<meta\b[^>]*>/gi)) {
    const a = attrs(m[0]);
    if ((a['http-equiv'] || '').toLowerCase() === 'refresh') {
      const mm = /url\s*=\s*['"]?([^'";]+)/i.exec(a.content || '');
      if (mm) { try { return new URL(mm[1].trim(), pageUrl).href; } catch (_) { return null; } }
    }
  }
  if (html.length < 20_000) {
    const js = /(?:window\.|document\.|top\.)?location(?:\.href)?\s*=\s*['"]([^'"]+)['"]|location\.(?:replace|assign)\(\s*['"]([^'"]+)['"]/i.exec(head);
    if (js) { try { return new URL(js[1] || js[2], pageUrl).href; } catch (_) { return null; } }
  }
  return null;
}

// 실제 그림인지 앞부분으로 확인합니다(사이트가 그림 대신 HTML 오류 화면을 주는 경우가 많음).
export function sniff(b: Uint8Array, ctype: string): string | null {
  if (b.length < 8) return null;
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return 'image/gif';
  if (b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0) return 'image/x-icon';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b.length > 12 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  if (b[0] === 0x42 && b[1] === 0x4d) return 'image/bmp';
  const head = new TextDecoder('latin1').decode(b.subarray(0, 2048)).replace(/^\ufeff/, '').trimStart();
  if ((/^<(\?xml|svg|!--|!doctype svg)/i.test(head) || /svg/.test(ctype)) && /<svg[\s>]/i.test(head)) return 'image/svg+xml';
  return null;
}
function b64(b: Uint8Array) {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}
function fromDataUrl(u: string): Uint8Array | null {
  const m = /^data:image\/[a-z0-9.+-]+(;charset=[^;,]+)?(;base64)?,(.*)$/i.exec(u);
  if (!m) return null;
  try {
    if (m[2]) { const bin = atob(m[3]); const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; }
    return new TextEncoder().encode(decodeURIComponent(m[3]));
  } catch (_) { return null; }
}

export async function findIcon(raw: string, d: Deps): Promise<{ ok: true; data: string; from: string } | { ok: false; error: string }> {
  let start: URL;
  try { start = new URL(raw); } catch (_) { return { ok: false, error: '주소 형식이 맞지 않습니다.' }; }
  let cands: Cand[] = [], pageErr: Why | null = null, pageUrl = start.href;
  try {
    const p = await get(start.href, 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5', PAGE_MAX, true, d);
    pageUrl = p.url;
    const html = new TextDecoder('latin1').decode(p.bytes);   // 링크 주소는 영문이라 글자 인코딩(EUC-KR 등)과 상관없이 읽힘
    cands = parseIcons(html, p.url);
    if (!cands.length) {
      const nx = nextPage(html, p.url);
      if (nx && nx !== p.url) {
        try { const p2 = await get(nx, 'text/html,*/*;q=0.5', PAGE_MAX, true, d); pageUrl = p2.url; cands = parseIcons(new TextDecoder('latin1').decode(p2.bytes), p2.url); }
        catch (_) { /* 넘어간 화면을 못 열면 첫 화면 기준으로 계속 */ }
      }
    }
  } catch (e) { pageErr = netWhy(e); }
  // 사내망·없는 주소면 더 해 볼 것이 없음
  if (pageErr && /사내망|찾을 수 없|http\/https|계정 정보|포트|제때/.test(pageErr.message)) return { ok: false, error: pageErr.message };
  const fb = (u: string) => { try { const x = new URL('/favicon.ico', u).href; if (!cands.some((c) => c.url === x)) cands.push({ url: x, size: 16, kind: 'fallback', q: quality(16, 'fallback') }); } catch (_) { /* 무시 */ } };
  fb(pageUrl); fb(start.href);
  const order = cands.map((c, i) => ({ c, i })).sort((a, b) => b.c.q - a.c.q || a.i - b.i).map((x) => x.c);
  let notImage = false;
  for (const c of order.slice(0, 6)) {
    try {
      let bytes: Uint8Array | null, type = '';
      if (c.url.startsWith('data:')) { bytes = fromDataUrl(c.url); if (!bytes || bytes.length > IMG_MAX) continue; }
      else { const r = await get(c.url, 'image/avif,image/webp,image/png,image/svg+xml,image/*;q=0.8,*/*;q=0.5', IMG_MAX, false, d); bytes = r.bytes; type = r.type; }
      const mime = sniff(bytes, type);
      if (!mime) { notImage = true; continue; }
      return { ok: true, data: 'data:' + mime + ';base64,' + b64(bytes), from: c.url.startsWith('data:') ? '(페이지 안에 들어 있는 그림)' : c.url };
    } catch (_) { /* 다음 후보 */ }
  }
  if (pageErr) return { ok: false, error: pageErr.message };
  return { ok: false, error: '사이트에 아이콘이 없습니다.' + (notImage ? ' (아이콘 주소가 그림이 아닌 화면을 돌려줍니다.)' : '') };
}

/* ───── 요청 처리 ───── */
function cors(origin: string | null, d: Deps): Record<string, string> {
  const list = (d.env('PORTAL_ORIGINS') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  return {
    'Access-Control-Allow-Origin': !list.length ? '*' : (origin && list.includes(origin) ? origin : list[0]),
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-region',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  };
}
export async function handle(req: Request, d: Deps): Promise<Response> {
  const origin = req.headers.get('origin');
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors(origin, d), 'content-type': 'application/json; charset=utf-8' } });
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(origin, d) });
  if (req.method !== 'POST') return json({ error: 'POST로 불러 주세요.' }, 405);
  const auth = req.headers.get('authorization') || '';
  if (!/^Bearer\s+\S+/i.test(auth)) return json({ error: '로그인이 필요합니다.' }, 401);
  const mgr = await d.isManager(auth).catch(() => null);
  if (mgr === null) return json({ error: '로그인이 만료되었습니다. 다시 로그인해 주세요.' }, 401);
  if (!mgr) return json({ error: '서비스 담당자나 관리자만 쓸 수 있습니다.' }, 403);
  let body: { url?: unknown } = {};
  try { body = await req.json(); } catch (_) { /* 빈 몸 */ }
  const url = String(body.url ?? '').trim();
  if (!url || url.length > 2000 || !/^https?:\/\//i.test(url)) return json({ error: 'http:// 또는 https://로 시작하는 서비스 주소를 보내 주세요.' }, 400);
  try { return json(await findIcon(url, d)); }
  catch (e) { return json({ ok: false, error: netWhy(e).message }); }
}

/* ───── 실제 실행 ───── */
function realDeps(): Deps {
  const env = (k: string) => Deno.env.get(k);
  return {
    env,
    fetch: (u, init) => fetch(u, init),
    resolve: async (host) => {
      const all: string[] = [];
      let notFound = 0;
      for (const t of ['A', 'AAAA'] as const) {
        try { all.push(...await Deno.resolveDns(host, t)); }
        catch (e) { if ((e as Error).name === 'NotFound' || /no record|NXDOMAIN|not found/i.test(String((e as Error).message))) notFound++; else return null; }
      }
      return all.length ? all : (notFound === 2 ? [] : null);
    },
    isManager: async (auth) => {
      const url = env('SUPABASE_URL'), key = env('SUPABASE_ANON_KEY');
      if (!url || !key) return null;
      const r = await fetch(url + '/rest/v1/rpc/is_manager', { method: 'POST', headers: { apikey: key, authorization: auth, 'content-type': 'application/json' }, body: '{}' });
      if (r.status === 401 || r.status === 403) return null;
      if (!r.ok) return null;
      return (await r.json()) === true;
    },
  };
}
if (!(globalThis as { SITEICON_TEST?: boolean }).SITEICON_TEST) {
  const d = realDeps();
  Deno.serve((req) => handle(req, d));
}
