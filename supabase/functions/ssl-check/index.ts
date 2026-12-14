// =========================================================================
// ssl-check: SSL 인증서 관리(/ssl/) 서버 함수
//   POST /preview    {host}  관리자: 도메인의 인증서를 읽어 보여 주기만 합니다(등록 화면의 '읽어 오기').
//   POST /check      {id}    관리자: 도메인 하나를 지금 확인하고 저장합니다.
//   POST /check-all          관리자: 모든 도메인을 지금 확인하고 저장합니다(메일은 보내지 않음).
//   POST /test-mail          관리자: 내 메일로 시험 메일을 보냅니다.
//   POST /cron               예약 실행(매일 오전 7시): 모두 확인 → 알림 메일, 월요일엔 주간 요약.
//
// 인증서는 각 도메인의 443 포트에 접속해 서버가 보내 주는 공개 인증서만 받고 바로 끊습니다.
// 페이지 요청, 로그인, 취약점 점검은 하지 않습니다. 개인키는 다루지 않습니다.
//
// 설정(Edge Functions > Secrets): 새로 넣을 것은 없습니다. C1 리포트 설정을 같이 씁니다.
//   예약 키: SSL_CRON_SECRET, 비우면 C1_CRON_SECRET
//   메일 계정: SSL_SMTP_USER / SSL_SMTP_PASS / SSL_SMTP_HOST / SSL_SMTP_PORT / SSL_SMTP_TLS
//              비우면 C1_SMTP_*를, 그것도 비우면 C1_IMAP_USER / C1_IMAP_PASS를 씁니다.
//   보낸 사람: SSL_MAIL_FROM(비우면 C1_MAIL_FROM, 그것도 비우면 메일 계정), SSL_MAIL_FROM_NAME
//   받는 사람: SSL_ALERT_TO(쉼표로 여러 명). 비우면 포털 관리자 전원
//   SSL_TEST_TO: 넣으면 모든 메일을 이 주소로만 보냅니다(시험용).
//   PORTAL_URL: 메일 속 링크(기본 https://portal.n2soft.co.kr), PORTAL_ORIGINS: 화면 주소(쉼표, CORS)
// SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_DB_URL은 Supabase가 자동으로 넣어 줍니다.
//
// 배포할 때 "Verify JWT(JWT 확인)"는 끕니다(예약 실행에는 로그인 토큰이 없음). 로그인 확인은 아래 코드가 합니다.
// 서울 지역에서 실행되도록 부릅니다(x-region: ap-northeast-2 또는 ?forceFunctionRegion=ap-northeast-2).
// =========================================================================
import postgres from 'npm:postgres@3.4.7';

type Sql = ReturnType<typeof postgres>;
type Conn = { read(p: Uint8Array): Promise<number | null>; write(p: Uint8Array): Promise<number>; close(): void };
export interface Deps {
  sql: Sql;
  env: (name: string) => string | undefined;
  /** 포털 로그인 토큰을 확인하고 메일 주소(소문자)를 돌려줍니다. 틀리면 ''. */
  verifyUser: (token: string, apikey: string) => Promise<string>;
  /** TCP(tls=false) 또는 TLS(tls=true) 연결. 인증서 읽기는 TCP, 메일은 TLS. */
  connect: (hostname: string, port: number, tls: boolean) => Promise<Conn>;
  startTls: (conn: Conn, hostname: string) => Promise<Conn>;
  /** 인증서가 믿을 수 있는지(발급 기관·이름·기간) 확인. 문제가 없으면 null, 있으면 오류 글. */
  tlsVerify: (hostname: string, port: number) => Promise<string | null>;
  /** TLS 1.2를 받지 않는 서버용: node:tls로 인증서 묶음(DER)을 받습니다. 안 되면 null. */
  nodePeer: (hostname: string, port: number) => Promise<Uint8Array[] | null>;
  /** 도메인의 IP 주소. 알 수 없으면 null(확인 생략), 없는 도메인이면 []. */
  resolve: (hostname: string) => Promise<string[] | null>;
  now: () => number;
}

/* ───────── 공통 ───────── */
class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }
const enc = new TextEncoder();
const dec = new TextDecoder();
const KST_MS = 9 * 3600_000, DAY_MS = 86400_000;
const pad = (n: number) => String(n).padStart(2, '0');
const kstDay = (ms: number) => Math.floor((ms + KST_MS) / DAY_MS);
const ymd = (ms: number) => { const d = new Date(ms + KST_MS); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; };
const md = (ms: number) => { const d = new Date(ms + KST_MS); return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일`; };
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const list = (s: string) => s.split(/[,;\s]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
const EMAIL_RE = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/;
const HOST_RE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
export const ALERT_DAYS = [60, 30, 14, 7, 3, 1, 0];
const IO_TIMEOUT = 10_000;
function timeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([p, new Promise<T>((_, rej) => { t = setTimeout(() => rej(new Error(`${what} 응답이 ${Math.round(ms / 1000)}초 동안 없어요.`)), ms); })]).finally(() => clearTimeout(t));
}
function concat(a: Uint8Array, b: Uint8Array) { const o = new Uint8Array(a.length + b.length); o.set(a); o.set(b, a.length); return o; }
async function writeAll(conn: Conn, data: Uint8Array) {
  let off = 0;
  while (off < data.length) off += await timeout(conn.write(data.subarray(off)), IO_TIMEOUT, '쓰기');
}
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('').toUpperCase();
const b64 = (s: string | Uint8Array) => { const u = typeof s === 'string' ? enc.encode(s) : s; let bin = ''; for (let i = 0; i < u.length; i += 0x8000) bin += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(bin); };

/* ───────── 인증서(X.509 DER) 읽기 ───────── */
type Tlv = { tag: number; hs: number; start: number; end: number };
function tlv(b: Uint8Array, off: number): Tlv {
  if (off + 2 > b.length) throw new Error('인증서 형식이 올바르지 않아요.');
  const tag = b[off]; let len = b[off + 1]; let p = off + 2;
  if (len & 0x80) {
    const n = len & 0x7f; if (n < 1 || n > 4) throw new Error('인증서 형식이 올바르지 않아요.');
    len = 0; for (let i = 0; i < n; i++) len = len * 256 + b[p++];
  }
  if (p + len > b.length) throw new Error('인증서 형식이 올바르지 않아요.');
  return { tag, hs: off, start: p, end: p + len };
}
function kids(b: Uint8Array, t: Tlv): Tlv[] { const o: Tlv[] = []; let p = t.start; while (p < t.end) { const c = tlv(b, p); o.push(c); p = c.end; } return o; }
function oidOf(b: Uint8Array, t: Tlv) {
  const v = b.subarray(t.start, t.end); if (!v.length) return '';
  const parts = [Math.floor(v[0] / 40), v[0] % 40]; let n = 0;
  for (let i = 1; i < v.length; i++) { n = n * 128 + (v[i] & 0x7f); if (!(v[i] & 0x80)) { parts.push(n); n = 0; } }
  return parts.join('.');
}
function strOf(b: Uint8Array, t: Tlv) {
  const v = b.subarray(t.start, t.end);
  if (t.tag === 0x0c) return dec.decode(v);                                                    // UTF8String
  if (t.tag === 0x1e) { let s = ''; for (let i = 0; i + 1 < v.length; i += 2) s += String.fromCharCode((v[i] << 8) | v[i + 1]); return s; } // BMPString
  if (t.tag === 0x1c) { let s = ''; for (let i = 0; i + 3 < v.length; i += 4) s += String.fromCodePoint(((v[i] << 24) | (v[i + 1] << 16) | (v[i + 2] << 8) | v[i + 3]) >>> 0); return s; }
  return String.fromCharCode(...v);                                                            // Printable, IA5, T61, Visible
}
function nameOf(b: Uint8Array, t: Tlv) {
  const out: Record<string, string> = {};
  for (const set of kids(b, t)) for (const atv of kids(b, set)) {
    const [o, v] = kids(b, atv); if (!o || !v) continue;
    const id = oidOf(b, o), key = id === '2.5.4.3' ? 'CN' : id === '2.5.4.10' ? 'O' : id === '2.5.4.11' ? 'OU' : '';
    if (key && !out[key]) out[key] = strOf(b, v);
  }
  return out;
}
function timeOf(b: Uint8Array, t: Tlv) {
  const s = String.fromCharCode(...b.subarray(t.start, t.end));
  const m = t.tag === 0x17 ? s.match(/^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?Z$/) : s.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?(?:\.\d+)?Z$/);
  if (!m) throw new Error('인증서 날짜 형식이 올바르지 않아요.');
  let y = Number(m[1]); if (t.tag === 0x17) y += y < 50 ? 2000 : 1900;
  return Date.UTC(y, Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6] ?? 0));
}
export type CertInfo = {
  subject: string; issuer: string; issuerCn: string; notBefore: number; notAfter: number; sans: string[];
  serial: string; fingerprint: string; selfSigned: boolean; kind: 'single' | 'wildcard' | 'multi';
};
export async function parseCert(der: Uint8Array): Promise<CertInfo> {
  const cert = tlv(der, 0);
  const [tbs] = kids(der, cert);
  const f = kids(der, tbs); let i = 0;
  if (f[0]?.tag === 0xa0) i++;
  const serialT = f[i++]; i++; // 서명 방식
  const issuerT = f[i++], validityT = f[i++], subjectT = f[i++];
  const [nb, na] = kids(der, validityT);
  const issuer = nameOf(der, issuerT), subject = nameOf(der, subjectT);
  const sans: string[] = [];
  const extA3 = f.slice(i).find((x) => x.tag === 0xa3);
  if (extA3) {
    for (const ext of kids(der, kids(der, extA3)[0])) {
      const parts = kids(der, ext);
      if (oidOf(der, parts[0]) !== '2.5.29.17') continue;
      const val = parts[parts.length - 1];
      for (const g of kids(der, tlv(der, val.start))) {
        if (g.tag === 0x82) sans.push(String.fromCharCode(...der.subarray(g.start, g.end)).toLowerCase());
        else if (g.tag === 0x87) { const ip = der.subarray(g.start, g.end); sans.push(ip.length === 4 ? Array.from(ip).join('.') : hex(ip)); }
      }
    }
  }
  let sb = der.subarray(serialT.start, serialT.end); while (sb.length > 1 && sb[0] === 0) sb = sb.subarray(1);
  const fp = new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(der) as Uint8Array<ArrayBuffer>));
  const a = der.subarray(issuerT.hs, issuerT.end), s = der.subarray(subjectT.hs, subjectT.end);
  const selfSigned = a.length === s.length && a.every((x, k) => x === s[k]);
  const dns = sans.filter((x) => /[a-z]/.test(x));
  const kind = dns.some((x) => x.startsWith('*.')) ? 'wildcard' : new Set(dns.map((x) => x.replace(/^www\./, ''))).size > 1 ? 'multi' : 'single';
  const issuerName = issuer.O && issuer.CN && issuer.O !== issuer.CN ? issuer.O : (issuer.O || issuer.CN || '알 수 없음');
  return {
    subject: subject.CN || dns[0] || '', issuer: issuerName, issuerCn: issuer.CN || '', notBefore: timeOf(der, nb), notAfter: timeOf(der, na),
    sans: dns.length ? dns : (subject.CN ? [subject.CN.toLowerCase()] : []), serial: hex(sb), fingerprint: hex(fp), selfSigned, kind,
  };
}
/** 인증서 이름이 접속한 도메인과 맞는지(와일드카드는 한 단계만) */
export function nameMatches(host: string, names: string[]) {
  host = host.toLowerCase();
  return names.some((n) => {
    n = n.toLowerCase();
    if (n === host) return true;
    if (!n.startsWith('*.')) return false;
    const suf = n.slice(1); if (!host.endsWith(suf)) return false;
    const left = host.slice(0, -suf.length); return left.length > 0 && !left.includes('.');
  });
}

/* ───────── TLS 1.2로 인증서 묶음 받기 ─────────
   TLS 1.3은 인증서를 암호화해서 보내므로 TLS 1.2만 제안해 서버가 보내는 인증서를 그대로 읽습니다.
   인증서를 받으면 바로 연결을 끊습니다(암호 협상을 끝내지 않음). */
class TlsAlert extends Error { constructor(public code: number) { super(`서버가 TLS 1.2 연결을 거절했어요(경고 ${code}).`); } }
const u16 = (n: number) => [(n >> 8) & 255, n & 255];
function clientHello(host: string): Uint8Array {
  const sni = Array.from(enc.encode(host));
  const suites = [0xc02b, 0xc02f, 0xc02c, 0xc030, 0xcca9, 0xcca8, 0xc023, 0xc027, 0xc024, 0xc028, 0xc009, 0xc013, 0xc00a, 0xc014, 0x009c, 0x009d, 0x003c, 0x003d, 0x002f, 0x0035, 0x000a, 0x00ff];
  const ext: number[] = [];
  const add = (type: number, data: number[]) => ext.push(...u16(type), ...u16(data.length), ...data);
  const name = [0, ...u16(sni.length), ...sni];
  add(0x0000, [...u16(name.length), ...name]);                                     // 서버 이름(SNI)
  add(0x000a, [...u16(8), ...u16(0x001d), ...u16(0x0017), ...u16(0x0018), ...u16(0x0019)]); // 곡선
  add(0x000b, [1, 0]);                                                             // 점 형식
  const sigs = [0x0403, 0x0503, 0x0603, 0x0804, 0x0805, 0x0806, 0x0401, 0x0501, 0x0601, 0x0203, 0x0201];
  add(0x000d, [...u16(sigs.length * 2), ...sigs.flatMap(u16)]);                    // 서명 방식
  add(0x0017, []);                                                                 // extended master secret
  const body = [0x03, 0x03, ...crypto.getRandomValues(new Uint8Array(32)), 0, ...u16(suites.length * 2), ...suites.flatMap(u16), 1, 0, ...u16(ext.length), ...ext];
  const hs = [1, (body.length >> 16) & 255, (body.length >> 8) & 255, body.length & 255, ...body];
  return new Uint8Array([0x16, 0x03, 0x01, ...u16(hs.length), ...hs]);
}
function certList(msg: Uint8Array): Uint8Array[] {
  const total = (msg[0] << 16) | (msg[1] << 8) | msg[2]; const out: Uint8Array[] = []; let p = 3;
  while (p + 3 <= 3 + total && p + 3 <= msg.length) {
    const n = (msg[p] << 16) | (msg[p + 1] << 8) | msg[p + 2]; p += 3;
    if (p + n > msg.length) break;
    out.push(msg.slice(p, p + n)); p += n;
  }
  if (!out.length) throw new Error('서버가 인증서를 보내지 않았어요.');
  return out;
}
export async function fetchChain12(d: Deps, host: string, port: number): Promise<Uint8Array[]> {
  const conn = await timeout(d.connect(host, port, false), IO_TIMEOUT, '접속');
  try {
    await writeAll(conn, clientHello(host));
    let buf = new Uint8Array(0), hs = new Uint8Array(0);
    const until = Date.now() + IO_TIMEOUT;
    for (;;) {
      while (hs.length >= 4) {
        const type = hs[0], len = (hs[1] << 16) | (hs[2] << 8) | hs[3];
        if (hs.length < 4 + len) break;
        const msg = hs.subarray(4, 4 + len); hs = hs.subarray(4 + len);
        if (type === 11) return certList(msg);
        if (type === 14) throw new Error('서버가 인증서를 보내지 않았어요.');
      }
      while (buf.length < 5 || buf.length < 5 + ((buf[3] << 8) | buf[4])) {
        const chunk = new Uint8Array(16384);
        const n = await timeout(conn.read(chunk), Math.max(1, until - Date.now()), '서버');
        if (n === null) throw new Error('서버가 연결을 끊었어요.');
        buf = concat(buf, chunk.subarray(0, n));
        if (buf.length > 512 * 1024) throw new Error('서버 응답이 너무 커요.');
      }
      const type = buf[0], len = (buf[3] << 8) | buf[4], frag = buf.subarray(5, 5 + len); buf = buf.subarray(5 + len);
      if (type === 0x15) throw new TlsAlert(frag[1] ?? 0);
      if (type === 0x16) hs = concat(hs, frag);
      else if (type !== 0x14) throw new Error('TLS 서버가 아니에요(443 포트에서 다른 서비스가 응답).');
    }
  } finally { try { conn.close(); } catch (_) { /* 이미 닫힘 */ } }
}

/* ───────── 도메인 하나 확인 ───────── */
export type Trust = 'ok' | 'expired' | 'name' | 'chain' | 'untrusted' | 'self' | 'unknown';
export type Inspect =
  | { ok: true; host: string; cert: CertInfo; chain: number; trust: Trust; trustError: string | null; via: 'tls12' | 'node' }
  | { ok: false; host: string; error: string };
function isPrivateIp(ip: string) {
  if (/^\d+\.\d+\.\d+\.\d+$/.test(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v = ip.toLowerCase();
  return v === '::1' || v === '::' || /^f[cd]/.test(v) || /^fe[89ab]/.test(v) || /^::ffff:(10|127|192\.168|169\.254)\./.test(v);
}
export function normalizeHost(raw: string) {
  let h = String(raw ?? '').trim().toLowerCase();
  h = h.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/[/?#].*$/, '').replace(/:\d+$/, '').replace(/\.$/, '');
  return h;
}
function classify(err: string, cert: CertInfo, chain: number): Trust {
  if (/expired|notvalidyet/i.test(err)) return 'expired';
  if (/NotValidForName|not valid for name|CertNotValidForName/i.test(err)) return 'name';
  if (/UnknownIssuer|unknown issuer|UnknownCA|self.signed|unable to get local issuer/i.test(err)) return cert.selfSigned ? 'self' : chain <= 1 ? 'chain' : 'untrusted';
  if (/invalid peer certificate|certificate/i.test(err)) return 'untrusted';
  return 'unknown';   // 접속 문제 등: 인증서 자체는 읽었음
}
export async function inspect(d: Deps, rawHost: string, port = 443): Promise<Inspect> {
  const host = normalizeHost(rawHost);
  if (!HOST_RE.test(host) || host.length > 253) return { ok: false, host, error: '도메인 형식이 아니에요. 예: www.example.co.kr' };
  const ips = await d.resolve(host).catch(() => null);
  if (ips && !ips.length) return { ok: false, host, error: '도메인을 찾지 못했어요(DNS에 주소가 없음).' };
  if (ips && ips.some(isPrivateIp)) return { ok: false, host, error: '내부 주소로 연결되는 도메인은 확인할 수 없어요.' };
  let chain: Uint8Array[] | null = null, via: 'tls12' | 'node' = 'tls12', firstErr = '';
  try { chain = await fetchChain12(d, host, port); }
  catch (e) {
    firstErr = (e as Error).message;
    // TLS 1.2를 거절하거나(TLS 1.3 전용) 형식이 다르면 node:tls로 다시
    if (e instanceof TlsAlert || /TLS 서버가 아니에요|형식/.test(firstErr)) {
      try { chain = await d.nodePeer(host, port); via = 'node'; } catch (e2) { firstErr = (e2 as Error).message || firstErr; }
    }
  }
  if (!chain || !chain.length) return { ok: false, host, error: firstErr || '인증서를 읽지 못했어요.' };
  let cert: CertInfo;
  try { cert = await parseCert(chain[0]); } catch (e) { return { ok: false, host, error: (e as Error).message }; }
  let trustError: string | null = null;
  try { trustError = await d.tlsVerify(host, port); } catch (e) { trustError = (e as Error).message; }
  let trust: Trust;
  if (cert.notAfter <= d.now()) trust = 'expired';
  else if (!nameMatches(host, cert.sans)) trust = 'name';
  else if (!trustError) trust = 'ok';
  else trust = classify(trustError, cert, chain.length);
  return { ok: true, host, cert, chain: chain.length, trust, trustError: trustError ? trustError.slice(0, 300) : null, via };
}

/* ───────── 설정 ───────── */
type Settings = {
  cronSecret: string;
  smtp: { host: string; port: number; user: string; pass: string; ssl: boolean };
  mail: { from: string; fromName: string; alertTo: string[]; testTo: string };
  portalUrl: string; origins: string[];
};
function settings(d: Deps): Settings {
  const e = (k: string, def = '') => (d.env(k) ?? '').trim() || def;
  const user = e('SSL_SMTP_USER', e('C1_SMTP_USER', e('C1_IMAP_USER')));
  const port = Number(e('SSL_SMTP_PORT', e('C1_SMTP_PORT', '465'))) || 465;
  const tlsMode = e('SSL_SMTP_TLS', e('C1_SMTP_TLS'));
  return {
    cronSecret: e('SSL_CRON_SECRET', e('C1_CRON_SECRET')),
    smtp: { host: e('SSL_SMTP_HOST', e('C1_SMTP_HOST', 'ezsmtp.bizmeka.com')), port, user, pass: d.env('SSL_SMTP_PASS') || d.env('C1_SMTP_PASS') || d.env('C1_IMAP_PASS') || '',
      ssl: /^(ssl|tls)$/i.test(tlsMode) || (!/^starttls$/i.test(tlsMode) && port === 465) },
    mail: { from: e('SSL_MAIL_FROM', e('C1_MAIL_FROM', user)), fromName: e('SSL_MAIL_FROM_NAME', '엔투소프트 SSL 인증서 관리'), alertTo: list(e('SSL_ALERT_TO')), testTo: e('SSL_TEST_TO') },
    portalUrl: e('PORTAL_URL', 'https://portal.n2soft.co.kr').replace(/\/+$/, ''),
    origins: list(e('PORTAL_ORIGINS')).map((o) => o.replace(/\/+$/, '')),
  };
}

/* ───────── 메일(SMTP) ───────── */
class Reader {
  private buf = new Uint8Array(0);
  constructor(private conn: Conn) {}
  async line(): Promise<string> {
    for (;;) {
      for (let i = 0; i + 1 < this.buf.length; i++) if (this.buf[i] === 13 && this.buf[i + 1] === 10) { const l = this.buf.subarray(0, i); this.buf = this.buf.subarray(i + 2); return dec.decode(l); }
      const chunk = new Uint8Array(8192);
      const n = await timeout(this.conn.read(chunk), 30_000, '메일 서버');
      if (n === null) throw new Error('메일 서버 연결이 끊어졌어요.');
      this.buf = concat(this.buf, chunk.subarray(0, n));
    }
  }
}
function encWord(s: string) {
  if (/^[\x20-\x7e]*$/.test(s)) return s;
  const parts: string[] = []; let cur = '';
  for (const ch of s) { if (enc.encode(cur + ch).length > 42) { parts.push(cur); cur = ch; } else cur += ch; }
  if (cur) parts.push(cur);
  return parts.map((p) => `=?UTF-8?B?${b64(p)}?=`).join('\r\n ');
}
function htmlToText(html: string) {
  return html.replace(/<(style|head|title)\b[\s\S]*?<\/\1>/gi, '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|tr|li|h\d|table)>/gi, '\n').replace(/<\/t[dh]>/gi, '\t').replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .split('\n').map((l) => l.replace(/[ \t]+/g, ' ').trim()).filter((l, i, a) => l || (a[i - 1] ?? '') !== '').join('\r\n').trim();
}
function buildMime(s: Settings, to: string[], subject: string, html: string, now: number) {
  const boundary = 'n2-' + crypto.randomUUID();
  const d = new Date(now + KST_MS), DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const date = `${DAY[d.getUTCDay()]}, ${pad(d.getUTCDate())} ${MON[d.getUTCMonth()]} ${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} +0900`;
  const domain = (s.mail.from.split('@')[1] || 'n2soft.co.kr').replace(/[^A-Za-z0-9.-]/g, '');
  const part = (type: string, body: string) => `--${boundary}\r\nContent-Type: ${type}; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(body).replace(/.{1,76}/g, '$&\r\n')}`;
  return [`From: ${encWord(s.mail.fromName)} <${s.mail.from}>`, `To: ${to.join(',\r\n ')}`, `Subject: ${encWord(subject.replace(/[\r\n]+/g, ' '))}`, `Date: ${date}`,
    `Message-ID: <${crypto.randomUUID()}@${domain}>`, 'MIME-Version: 1.0', `Content-Type: multipart/alternative; boundary="${boundary}"`].join('\r\n') +
    `\r\n\r\n${part('text/plain', htmlToText(html))}${part('text/html', html)}--${boundary}--\r\n`;
}
async function sendMail(d: Deps, s: Settings, to: string[], subject: string, html: string): Promise<string[]> {
  const rcpt = s.mail.testTo ? [s.mail.testTo] : [...new Set(to.filter((x) => EMAIL_RE.test(x)))];
  if (!rcpt.length) throw new Error('받는 사람이 없어요. 포털 관리자 메일이나 SSL_ALERT_TO를 확인하세요.');
  if (!s.smtp.user || !s.smtp.pass || !s.mail.from) throw new Error('메일 발송 설정이 없어요(C1_SMTP_USER/C1_SMTP_PASS 또는 SSL_SMTP_USER/SSL_SMTP_PASS).');
  let conn = await timeout(d.connect(s.smtp.host, s.smtp.port, s.smtp.ssl), 30_000, '메일 서버');
  let r = new Reader(conn);
  const reply = async () => { const lines: string[] = []; for (;;) { const l = await r.line(); lines.push(l.slice(4)); if (l.length < 4 || l[3] !== '-') return { code: Number(l.slice(0, 3)), text: lines.join(' ') }; } };
  const cmd = async (line: string, ok: number[], what = line.split(' ')[0]) => {
    await writeAll(conn, enc.encode(line + '\r\n')); const res = await reply();
    if (!ok.includes(res.code)) throw new Error(`메일 서버가 ${what}을(를) 거절했어요 (${res.code} ${res.text.slice(0, 160)})`);
    return res;
  };
  try {
    const hello = await reply(); if (hello.code !== 220) throw new Error(`메일 서버가 연결을 받지 않았어요 (${hello.code})`);
    let caps = (await cmd('EHLO n2soft-ssl-check', [250])).text.toUpperCase();
    if (!s.smtp.ssl) {
      if (!/\bSTARTTLS\b/.test(caps)) throw new Error('메일 서버가 암호화 연결을 지원하지 않아 보내지 않았어요.');
      await cmd('STARTTLS', [220]); conn = await d.startTls(conn, s.smtp.host); r = new Reader(conn);
      caps = (await cmd('EHLO n2soft-ssl-check', [250])).text.toUpperCase();
    }
    if (/AUTH[ =][^\n]*\bPLAIN\b/.test(caps)) await cmd('AUTH PLAIN ' + b64(`\u0000${s.smtp.user}\u0000${s.smtp.pass}`), [235], '로그인');
    else { await cmd('AUTH LOGIN', [334], '로그인'); await cmd(b64(s.smtp.user), [334], '로그인'); await cmd(b64(s.smtp.pass), [235], '로그인'); }
    await cmd(`MAIL FROM:<${s.mail.from}>`, [250], '보낸 사람');
    for (const x of rcpt) await cmd(`RCPT TO:<${x}>`, [250, 251], `받는 사람 ${x}`);
    await cmd('DATA', [354]);
    const body = buildMime(s, rcpt, (s.mail.testTo ? '[시험] ' : '') + subject, html, d.now()).replace(/^\./gm, '..');
    await writeAll(conn, enc.encode(body + '.\r\n'));
    const res = await reply(); if (res.code !== 250) throw new Error(`메일 서버가 본문을 거절했어요 (${res.code} ${res.text.slice(0, 160)})`);
    try { await cmd('QUIT', [221]); } catch (_) { /* 무시 */ }
    return rcpt;
  } finally { try { conn.close(); } catch (_) { /* 이미 닫힘 */ } }
}

/* ───────── DB에 저장 ───────── */
type DomainRow = {
  id: string; host: string; customer: string; customer_kind: string; expires_at: Date | null; serial: string | null; trust: string | null;
  fail_streak: number; check_ok: boolean | null; check_error: string | null; renew_stage: string; renew_note: string; renew_by: string | null; stale?: boolean;
};
type CheckResult = { id: string; host: string; ok: boolean; prevTrust: string | null; trust: string | null; error: string | null; renewed: { from: number | null; to: number } | null };
async function checkDomain(d: Deps, row: DomainRow, via: 'cron' | 'manual'): Promise<CheckResult> {
  const r = await inspect(d, row.host);
  const now = new Date(d.now());
  if (!r.ok) {
    await d.sql.begin(async (t) => {
      // 연속 실패는 하루에 한 번만 셉니다(같은 날 매일 확인을 다시 돌려도 그대로)
      await t`update public.ssl_domains d set checked_at = ${now}, check_ok = false, check_error = ${r.error},
              fail_streak = d.fail_streak + ${via === 'cron' ? t`(case when exists (select 1 from public.ssl_checks k where k.domain_id = d.id and k.via = 'cron' and not k.ok
                and (k.checked_at at time zone 'Asia/Seoul')::date = (${now}::timestamptz at time zone 'Asia/Seoul')::date) then 0 else 1 end)` : t`0`} where d.id = ${row.id}`;
      await t`insert into public.ssl_checks (domain_id, checked_at, ok, error, via) values (${row.id}, ${now}, false, ${r.error}, ${via})`;
    });
    return { id: row.id, host: row.host, ok: false, prevTrust: row.trust, trust: row.trust, error: r.error, renewed: null };
  }
  const c = r.cert, oldExp = row.expires_at ? new Date(row.expires_at).getTime() : null;
  const renewed = !!row.serial && c.serial !== row.serial && (oldExp === null || c.notAfter > oldExp);
  let recorded = false;
  await d.sql.begin(async (t) => {
    if (renewed) {
      const dup = await t`select 1 from public.ssl_renewals where domain_id = ${row.id} and new_serial = ${c.serial} limit 1`;
      if (!dup.length) {
        await t`insert into public.ssl_renewals (domain_id, detected_at, old_expires, new_expires, old_serial, new_serial, handled_by, note)
                values (${row.id}, ${now}, ${row.expires_at}, ${new Date(c.notAfter)}, ${row.serial}, ${c.serial}, ${row.renew_stage ? row.renew_by : null}, ${row.renew_note || ''})`;
        recorded = true;
      }
    }
    await t`update public.ssl_domains set expires_at = ${new Date(c.notAfter)}, issued_at = ${new Date(c.notBefore)}, issuer = ${c.issuer + (c.issuerCn && c.issuerCn !== c.issuer ? ' — ' + c.issuerCn : '')},
            subject = ${c.subject}, sans = ${d.sql.array(c.sans)}, serial = ${c.serial}, fingerprint = ${c.fingerprint}, cert_kind = ${c.kind}, trust = ${r.trust},
            checked_at = ${now}, check_ok = true, check_error = ${r.trustError}, fail_streak = 0 where id = ${row.id}`;
    if (recorded) await t`update public.ssl_domains set renew_stage = '', renew_note = '' where id = ${row.id}`;
    await t`insert into public.ssl_checks (domain_id, checked_at, ok, trust, expires_at, issuer, serial, error, via)
            values (${row.id}, ${now}, true, ${r.trust}, ${new Date(c.notAfter)}, ${c.issuer}, ${c.serial}, ${r.trustError}, ${via})`;
  });
  return { id: row.id, host: row.host, ok: true, prevTrust: row.trust, trust: r.trust, error: null, renewed: recorded ? { from: oldExp, to: c.notAfter } : null };
}
async function loadDomains(d: Deps, id?: string): Promise<DomainRow[]> {
  const rows = await d.sql<DomainRow[]>`
    select d.id, d.host, c.name as customer, c.kind as customer_kind, d.expires_at, d.serial, d.trust, d.fail_streak, d.check_ok, d.check_error,
           d.renew_stage, d.renew_note, d.renew_by,
           exists (select 1 from public.ssl_renewals r where r.old_serial = d.serial and r.domain_id <> d.id and r.new_expires > d.expires_at) as stale
      from public.ssl_domains d join public.ssl_customers c on c.id = d.customer_id
     where ${id ? d.sql`d.id = ${id}` : d.sql`true`}
     order by d.expires_at nulls first, d.host`;
  return rows;
}
async function pool<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length); let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (next < items.length) { const i = next++; out[i] = await fn(items[i]); } }));
  return out;
}

/* ───────── 알림 메일 ───────── */
const TRUST_TEXT: Record<string, string> = {
  name: '이름 불일치: 인증서에 이 도메인이 없어요', chain: '중간 인증서 누락: 일부 PC·앱에서 오류가 나요', untrusted: '믿을 수 없는 발급 기관(사설 인증서)',
  self: '자체 서명 인증서', expired: '만료된 인증서를 쓰고 있어요',
};
const PROBLEM = new Set(['name', 'chain', 'untrusted', 'self']);
type Item = { host: string; customer: string; expires: number | null; days: number | null; level: 'critical' | 'warning' | 'info'; reasons: string[] };
function daysLeft(exp: number | null, now: number) { return exp === null ? null : kstDay(exp) - kstDay(now); }
function expiryText(exp: number | null, now: number) {
  if (exp === null) return '';
  if (exp <= now) return `만료됨(${Math.max(0, kstDay(now) - kstDay(exp))}일 지남)`;
  const n = daysLeft(exp, now)!; return n === 0 ? '오늘 만료' : `만료 ${n}일 전`;
}
export function dailyItems(rows: DomainRow[], results: CheckResult[], now: number): Item[] {
  const byId = new Map(results.map((r) => [r.id, r]));
  const items: Item[] = [];
  for (const row of rows) {
    const exp = row.expires_at ? new Date(row.expires_at).getTime() : null, days = daysLeft(exp, now), res = byId.get(row.id);
    const reasons: string[] = []; let level: Item['level'] = 'info';
    if (exp !== null && (exp <= now || ALERT_DAYS.includes(days!))) { reasons.push(expiryText(exp, now)); level = exp <= now || days! <= 7 ? 'critical' : 'warning'; }
    if (row.fail_streak >= 2) { reasons.push(`접속 실패 ${row.fail_streak}일째${row.check_error ? ': ' + row.check_error : ''}`); level = 'critical'; }
    if (res?.ok && res.trust && PROBLEM.has(res.trust) && res.trust !== res.prevTrust) { reasons.push('새로 생긴 문제 · ' + TRUST_TEXT[res.trust]); if (level === 'info') level = 'warning'; }
    if (row.stale && reasons.length) reasons.push('교체 누락: 같은 인증서를 쓰던 다른 도메인은 새 인증서로 바뀌었어요');
    if (res?.renewed) reasons.push(`새 인증서 확인 · 만료일 ${res.renewed.from ? ymd(res.renewed.from) : '-'} → ${ymd(res.renewed.to)}`);
    if (reasons.length) items.push({ host: row.host, customer: row.customer, expires: exp, days, level, reasons });
  }
  const rank = { critical: 0, warning: 1, info: 2 };
  return items.sort((a, b) => rank[a.level] - rank[b.level] || (a.expires ?? 0) - (b.expires ?? 0));
}
function mailHtml(s: Settings, title: string, lead: string, items: Item[], now: number, emptyText = '') {
  const color = { critical: '#bc1d22', warning: '#9a5b00', info: '#2b6a3e' };
  const label = { critical: '긴급', warning: '확인', info: '알림' };
  const rows = items.map((it) => `<tr>
    <td style="padding:10px 8px;border-top:1px solid #e6e8eb;white-space:nowrap;vertical-align:top"><b style="color:${color[it.level]}">${label[it.level]}</b></td>
    <td style="padding:10px 8px;border-top:1px solid #e6e8eb;vertical-align:top"><b>${esc(it.host)}</b><br><span style="color:#5b616b;font-size:13px">${esc(it.customer)}</span></td>
    <td style="padding:10px 8px;border-top:1px solid #e6e8eb;white-space:nowrap;vertical-align:top">${it.expires ? esc(ymd(it.expires)) : '-'}<br><span style="color:#5b616b;font-size:13px">${it.days === null ? '' : it.expires! <= now ? '만료됨' : 'D-' + it.days}</span></td>
    <td style="padding:10px 8px;border-top:1px solid #e6e8eb;vertical-align:top;font-size:14px">${it.reasons.map(esc).join('<br>')}</td></tr>`).join('');
  return `<!doctype html><html><body style="margin:0;background:#f4f5f7;font-family:'Pretendard','Apple SD Gothic Neo','Malgun Gothic',sans-serif;color:#16181b">
<div style="max-width:680px;margin:0 auto;padding:24px 16px"><div style="background:#fff;border-radius:16px;padding:28px 24px">
<p style="margin:0 0 6px;color:#5b616b;font-size:13px">엔투소프트 SSL 인증서 관리 · ${esc(md(now))}</p>
<h1 style="margin:0 0 10px;font-size:20px">${esc(title)}</h1><p style="margin:0 0 18px;color:#3a3f46;font-size:15px;line-height:1.6">${esc(lead)}</p>
${items.length ? `<table style="width:100%;border-collapse:collapse;font-size:15px"><tr style="color:#5b616b;font-size:13px;text-align:left"><th style="padding:6px 8px">구분</th><th style="padding:6px 8px">도메인</th><th style="padding:6px 8px">만료일</th><th style="padding:6px 8px">내용</th></tr>${rows}</table>` : `<p style="margin:0;color:#3a3f46">${esc(emptyText)}</p>`}
<p style="margin:24px 0 0"><a href="${esc(s.portalUrl)}/ssl/" style="display:inline-block;background:#16181b;color:#fff;text-decoration:none;padding:12px 18px;border-radius:10px;font-weight:600">SSL 인증서 관리 열기</a></p>
</div><p style="color:#8a9099;font-size:12px;margin:14px 4px 0">매일 오전 7시에 확인합니다. 만료 60·30·14·7·3·1일 전과 당일에 알려 드려요.</p></div></body></html>`;
}
async function recipients(d: Deps, s: Settings) {
  if (s.mail.alertTo.length) return s.mail.alertTo;
  const rows = await d.sql<{ email: string }[]>`select email from public.members where role = 'admin' and active order by email`;
  return rows.map((r) => r.email);
}
async function mailOnce(d: Deps, s: Settings, kind: 'daily' | 'weekly', subject: string, html: string) {
  const day = ymd(d.now());
  const done = await d.sql`select 1 from public.ssl_mail_log where day = ${day} and kind = ${kind} and ok limit 1`;
  if (done.length) return { kind, skipped: '오늘 이미 보냈어요' };
  try {
    const to = await sendMail(d, s, await recipients(d, s), subject, html);
    await d.sql`insert into public.ssl_mail_log (day, kind, ok, recipients, detail) values (${day}, ${kind}, true, ${to.length}, ${subject}) on conflict do nothing`;
    return { kind, sent: to.length };
  } catch (e) {
    await d.sql`insert into public.ssl_mail_log (day, kind, ok, recipients, detail) values (${day}, ${kind}, false, 0, ${(e as Error).message.slice(0, 300)})`;
    return { kind, error: (e as Error).message };
  }
}
export async function runDaily(d: Deps, s: Settings) {
  const now = d.now();
  const before = await loadDomains(d);
  const results = await pool(before, 4, (row) => checkDomain(d, row, 'cron'));
  await d.sql`delete from public.ssl_checks where checked_at < now() - interval '400 days'`;
  const rows = await loadDomains(d);
  const items = dailyItems(rows, results, now);
  const mails: unknown[] = [];
  if (items.length) {
    const urgent = items.filter((i) => i.level !== 'info').length;
    const subject = urgent ? `[SSL 인증서] 확인할 도메인 ${urgent}개 · ${md(now)}` : `[SSL 인증서] 새 인증서 확인 · ${md(now)}`;
    const lead = urgent ? '만료가 가깝거나 문제가 생긴 인증서가 있어요. 연장을 진행해 주세요.' : '연장된 인증서를 자동으로 확인했어요.';
    mails.push(await mailOnce(d, s, 'daily', subject, mailHtml(s, urgent ? `확인할 도메인 ${urgent}개` : '새 인증서를 확인했어요', lead, items, now)));
  }
  if (new Date(now + KST_MS).getUTCDay() === 1) {   // 월요일
    const soon = rows.filter((r) => r.expires_at && daysLeft(new Date(r.expires_at).getTime(), now)! <= 60 || r.fail_streak >= 2 || (r.trust && PROBLEM.has(r.trust)) || r.stale)
      .map((r): Item => {
        const exp = r.expires_at ? new Date(r.expires_at).getTime() : null, days = daysLeft(exp, now);
        const reasons: string[] = [];
        if (exp !== null && days! <= 60) reasons.push(expiryText(exp, now));
        if (r.fail_streak >= 2) reasons.push(`접속 실패 ${r.fail_streak}일째`);
        if (r.trust && PROBLEM.has(r.trust)) reasons.push(TRUST_TEXT[r.trust]);
        if (r.stale) reasons.push('교체 누락');
        if (r.renew_stage) reasons.push(r.renew_stage === 'progress' ? '연장 진행 중' : '설치 대기');
        return { host: r.host, customer: r.customer, expires: exp, days, level: exp !== null && (exp <= now || days! <= 7) ? 'critical' : 'warning', reasons };
      });
    const ok = rows.length - soon.length;
    mails.push(await mailOnce(d, s, 'weekly', `[SSL 인증서] 주간 요약 · 60일 안 만료 ${soon.filter((x) => x.days !== null && x.days <= 60).length}개`,
      mailHtml(s, '이번 주 SSL 인증서', `등록된 도메인 ${rows.length}개 중 ${ok}개는 60일 넘게 남았고 문제가 없어요.`, soon, now, '60일 안에 만료되거나 문제가 있는 인증서가 없어요.')));
  }
  return { checked: results.length, failed: results.filter((r) => !r.ok).length, renewed: results.filter((r) => r.renewed).length, alerts: items.length, mails };
}

/* ───────── 요청 처리 ───────── */
async function requireAdmin(req: Request, d: Deps) {
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
  const email = token ? await d.verifyUser(token, req.headers.get('apikey') ?? '') : '';
  if (!email) throw new HttpError(401, '로그인이 필요해요. 포털에서 다시 로그인해 주세요.');
  const [m] = await d.sql<{ role: string }[]>`select role from public.members where email = ${email} and active`;
  if (!m) throw new HttpError(403, '포털 회원만 쓸 수 있어요.');
  if (m.role !== 'admin') throw new HttpError(403, 'SSL 인증서 관리는 포털 관리자만 쓸 수 있어요.');
  return email;
}
function sameSecret(a: string, b: string) {
  if (!a || !b || a.length !== b.length) return false;
  let x = 0; for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i); return x === 0;
}
function publicInspect(r: Inspect, now: number) {
  if (!r.ok) return r;
  const c = r.cert;
  return { ok: true, host: r.host, trust: r.trust, trustError: r.trustError, chain: r.chain, via: r.via,
    cert: { subject: c.subject, issuer: c.issuer, issuerCn: c.issuerCn, notBefore: new Date(c.notBefore).toISOString(), notAfter: new Date(c.notAfter).toISOString(),
      sans: c.sans, serial: c.serial, fingerprint: c.fingerprint, kind: c.kind, selfSigned: c.selfSigned }, daysLeft: daysLeft(c.notAfter, now) };
}
export async function handle(req: Request, d: Deps): Promise<Response> {
  const s = settings(d);
  const origin = (req.headers.get('origin') ?? '').replace(/\/+$/, '');
  const allow = !s.origins.length ? '*' : s.origins.includes(origin) ? origin : s.origins[0];
  const headers = {
    'Access-Control-Allow-Origin': allow, 'Vary': 'Origin', 'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-region',
    'Content-Type': 'application/json; charset=utf-8',
  };
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  try {
    if (req.method !== 'POST') throw new HttpError(405, 'POST로 불러 주세요.');
    const path = new URL(req.url).pathname.replace(/^.*?\/ssl-check/, '').replace(/\/+$/, '') || '/';
    const body = await req.json().catch(() => ({})) as Record<string, unknown>;
    let out: unknown;
    if (path === '/cron') {
      if (s.cronSecret.length < 32) throw new HttpError(500, '예약 키(C1_CRON_SECRET 또는 SSL_CRON_SECRET)가 설정되지 않았어요.');
      if (!sameSecret(req.headers.get('x-ssl-cron-secret') ?? '', s.cronSecret)) throw new HttpError(401, '예약 키가 맞지 않아요.');
      out = await runDaily(d, s);
    } else {
      const email = await requireAdmin(req, d);
      if (path === '/preview') {
        const host = normalizeHost(String(body.host ?? ''));
        out = publicInspect(await inspect(d, host), d.now());
      } else if (path === '/check') {
        const id = String(body.id ?? '');
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw new HttpError(404, '도메인을 찾지 못했어요.');
        const [row] = await loadDomains(d, id);
        if (!row) throw new HttpError(404, '도메인을 찾지 못했어요.');
        out = await checkDomain(d, row, 'manual');
      } else if (path === '/check-all') {
        const rows = await loadDomains(d);
        const res = await pool(rows, 4, (row) => checkDomain(d, row, 'manual'));
        out = { checked: res.length, failed: res.filter((r) => !r.ok).length, renewed: res.filter((r) => r.renewed).length };
      } else if (path === '/test-mail') {
        const now = d.now();
        const to = await sendMail(d, s, [email], '[SSL 인증서] 시험 메일', mailHtml(s, '시험 메일이에요', '이 메일이 보이면 SSL 인증서 알림 메일이 잘 도착합니다.', [], now, '알림이 필요할 때 이런 형식으로 보내 드려요.'));
        await d.sql`insert into public.ssl_mail_log (day, kind, ok, recipients, detail) values (${ymd(now)}, 'test', true, ${to.length}, ${'시험 메일 · ' + email})`;
        out = { sent: to };
      } else throw new HttpError(404, '없는 주소예요.');
    }
    return new Response(JSON.stringify(out ?? null), { status: 200, headers });
  } catch (e) {
    if (e instanceof HttpError) return new Response(JSON.stringify({ message: e.message }), { status: e.status, headers });
    console.error('ssl-check', e);
    return new Response(JSON.stringify({ message: (e as Error)?.message ? '처리하지 못했어요: ' + (e as Error).message.slice(0, 200) : '서버에서 처리하지 못했어요.' }), { status: 500, headers });
  }
}

/* ───────── 실제 실행 ───────── */
let realDeps: Deps | null = null;
function makeRealDeps(): Deps {
  const supabaseUrl = (Deno.env.get('SUPABASE_URL') ?? '').replace(/\/+$/, '');
  return {
    sql: postgres(Deno.env.get('SUPABASE_DB_URL') ?? '', { prepare: false, max: 3, idle_timeout: 20, onnotice: () => {} }),
    env: (k) => Deno.env.get(k),
    async verifyUser(token, apikey) {
      const key = Deno.env.get('SUPABASE_ANON_KEY') || apikey;
      if (!supabaseUrl || !key) return '';
      const r = await fetch(`${supabaseUrl}/auth/v1/user`, { headers: { apikey: key, Authorization: `Bearer ${token}` } });
      if (!r.ok) return '';
      const j = await r.json().catch(() => null);
      return String(j?.email ?? '').toLowerCase();
    },
    connect: (hostname, port, tls) => tls ? Deno.connectTls({ hostname, port }) : Deno.connect({ hostname, port }),
    // deno-lint-ignore no-explicit-any
    startTls: (conn, hostname) => Deno.startTls(conn as any, { hostname }),
    async tlsVerify(hostname, port) {
      let tcp: Deno.TcpConn | null = null, t: Deno.TlsConn | null = null;
      try {
        tcp = await timeout(Deno.connect({ hostname, port }), IO_TIMEOUT, '접속');
        t = await Deno.startTls(tcp, { hostname });
        await timeout(t.handshake(), IO_TIMEOUT, 'TLS');
        return null;
      } catch (e) { return String((e as Error)?.message ?? e); }
      finally { try { (t ?? tcp)?.close(); } catch (_) { /* 이미 닫힘 */ } }
    },
    async nodePeer(hostname, port) {
      const tls = await import('node:tls');
      return await new Promise<Uint8Array[] | null>((resolve, reject) => {
        const sock = tls.connect({ host: hostname, port, servername: hostname, rejectUnauthorized: false });
        const timer = setTimeout(() => { sock.destroy(); reject(new Error('서버 응답이 10초 동안 없어요.')); }, IO_TIMEOUT);
        sock.once('secureConnect', () => {
          clearTimeout(timer);
          try {
            const out: Uint8Array[] = []; const seen = new Set<string>();
            // deno-lint-ignore no-explicit-any
            let c: any = sock.getPeerCertificate(true);
            while (c && c.raw && !seen.has(c.fingerprint256)) { seen.add(c.fingerprint256); out.push(new Uint8Array(c.raw)); if (!c.issuerCertificate || c.issuerCertificate === c) break; c = c.issuerCertificate; }
            sock.end(); resolve(out.length ? out : null);
          } catch (e) { sock.destroy(); reject(e); }
        });
        sock.once('error', (e: Error) => { clearTimeout(timer); reject(e); });
      });
    },
    async resolve(hostname) {
      const out: string[] = []; let unknown = false;
      for (const type of ['A', 'AAAA'] as const) {
        try { out.push(...await Deno.resolveDns(hostname, type)); }
        catch (e) { if (!(e instanceof Deno.errors.NotFound)) unknown = true; }
      }
      return out.length ? out : unknown ? null : [];
    },
    now: () => Date.now(),
  };
}
// 테스트에서는 이 파일을 불러 handle()만 씁니다.
if (!(globalThis as { SSLCHECK_TEST?: boolean }).SSLCHECK_TEST) {
  Deno.serve((req) => handle(req, realDeps ??= makeRealDeps()));
}
