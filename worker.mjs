import { DurableObject } from 'cloudflare:workers';

const DEFAULT_ADMIN_KEY = 'lalitadmin123';

function corsHeadersFor(request) {
  const origin = request.headers.get('Origin') || '';
  const allowed =
    origin === 'https://bit.rifff.workers.dev' ||
    origin === 'https://lalitkishore-1021.github.io' ||
    origin.startsWith('http://127.0.0.1:') ||
    origin.startsWith('http://localhost:')
      ? origin
      : 'https://bit.rifff.workers.dev';
  return {
    'Access-Control-Allow-Origin': allowed,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Admin-Key, X-BitRiff-Session',
    'Access-Control-Expose-Headers': 'X-BitRiff-Session',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

const YT_TV_CLIENT_ID = '861556708454-d6dlm3lh05idd8npek18k6be8ba3oc68.apps.googleusercontent.com';
const YT_TV_CLIENT_SECRET = 'SboVhoG9s0rNafixCSGGKXAT';

function parseCookiesMap(cookieHeader) {
  const out = {};
  for (const part of String(cookieHeader || '').split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (k) out[k] = v;
  }
  return out;
}

function getBcSid(request, create = false) {
  const hdrSid = (request.headers.get('X-BitRiff-Session') || '').trim();
  if (/^[A-Za-z0-9_-]{16,80}$/.test(hdrSid)) return { sid: hdrSid, created: false };
  const cookies = parseCookiesMap(request.headers.get('Cookie') || '');
  const cookieSid = decodeURIComponent(cookies.bitriff_bc_sid || '').trim();
  if (/^[A-Za-z0-9_-]{16,80}$/.test(cookieSid)) return { sid: cookieSid, created: false };
  if (!create) return { sid: '', created: false };
  return { sid: crypto.randomUUID(), created: true };
}

function attachBcSid(headersObj, sid, requestUrl) {
  const h = new Headers(headersObj);
  if (sid) {
    h.set('X-BitRiff-Session', sid);
    const sec = requestUrl.protocol === 'https:' ? '; Secure' : '';
    h.append('Set-Cookie', `bitriff_bc_sid=${encodeURIComponent(sid)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${sec}`);
  }
  return h;
}

function parseIsoDurationSec(iso) {
  const m = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i.exec(String(iso || ''));
  if (!m) return null;
  const h = Number(m[1] || 0);
  const min = Number(m[2] || 0);
  const s = Number(m[3] || 0);
  const total = h * 3600 + min * 60 + s;
  return total > 0 ? total : null;
}

function cleanChannelArtist(name) {
  return String(name || '').replace(/\s+-\s+Topic$/i, '').trim() || 'Unknown Artist';
}

function pickThumbUrl(thumbs) {
  if (!thumbs || typeof thumbs !== 'object') return null;
  return thumbs.maxres?.url || thumbs.high?.url || thumbs.medium?.url || thumbs.standard?.url || thumbs.default?.url || null;
}

function extractCookieHeader(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return '';
  const m = text.match(/(?:^|\n|-H\s+['"]?|--cookie\s+['"]?)(?:cookie:\s*)([^'"\r\n]+)/i);
  if (m && m[1] && m[1].includes('=')) return m[1].trim();
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (const line of lines) {
    if (/^cookie:\s*/i.test(line)) return line.replace(/^cookie:\s*/i, '').trim();
  }
  return text.includes('=') ? text : '';
}

async function sapisidHash(sapisid, origin = 'https://music.youtube.com') {
  const ts = Math.floor(Date.now() / 1000);
  const data = new TextEncoder().encode(`${ts} ${sapisid} ${origin}`);
  const digest = await crypto.subtle.digest('SHA-1', data);
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `SAPISIDHASH ${ts}_${hex}`;
}

function findRenderers(root, key, out = []) {
  if (Array.isArray(root)) {
    for (const item of root) findRenderers(item, key, out);
  } else if (root && typeof root === 'object') {
    for (const [k, v] of Object.entries(root)) {
      if (k === key && v && typeof v === 'object' && !Array.isArray(v)) out.push(v);
      else findRenderers(v, key, out);
    }
  }
  return out;
}

function runsTextValue(node) {
  if (!node || typeof node !== 'object') return '';
  if (Array.isArray(node.runs)) return node.runs.map((r) => r?.text || '').join('');
  return String(node.simpleText || '');
}

async function readYtCookieAccount(cookieStr) {
  const cmap = parseCookiesMap(cookieStr);
  const secret = cmap.__Secure_3PAPISID || cmap['__Secure-3PAPISID'] || cmap.SAPISID || cmap['__Secure-1PAPISID'] || '';
  if (!secret) return null;
  const auth = await sapisidHash(secret, 'https://music.youtube.com');
  const res = await fetch('https://music.youtube.com/youtubei/v1/account/account_menu?alt=json&prettyPrint=false', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: cookieStr,
      Authorization: auth,
      'X-Origin': 'https://music.youtube.com',
      Origin: 'https://music.youtube.com',
      Referer: 'https://music.youtube.com/',
      'X-Goog-AuthUser': '0',
      'X-Youtube-Client-Name': '67',
      'X-Youtube-Client-Version': '1.20260401.01.00',
    },
    body: JSON.stringify({
      context: { client: { clientName: 'WEB_REMIX', clientVersion: '1.20260401.01.00', hl: 'en', gl: 'IN' }, user: {} },
    }),
  });
  if (!res.ok) return null;
  const json = await res.json().catch(() => null);
  const headers = findRenderers(json, 'activeAccountHeaderRenderer');
  if (!headers.length) return null;
  const h = headers[0];
  const name = runsTextValue(h.accountName) || 'YouTube Music';
  const email = runsTextValue(h.email) || null;
  const handle = runsTextValue(h.channelHandle) || email || null;
  const thumbs = h.accountPhoto?.thumbnails || [];
  const avatarUrl = thumbs.length ? thumbs[thumbs.length - 1].url : null;
  return {
    accountId: 'cookie-0',
    authUser: '0',
    name,
    email,
    avatarUrl,
    channels: [{ id: '0:own', name, handle, avatarUrl, brand: false }],
  };
}

async function readYtOAuthAccount(accessToken) {
  let name = null;
  let email = null;
  let handle = null;
  let avatarUrl = null;
  const hdrs = { Authorization: `Bearer ${accessToken}` };

  const [uiRes, chRes] = await Promise.all([
    fetch('https://www.googleapis.com/oauth2/v3/userinfo', { headers: hdrs }).catch(() => null),
    fetch('https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true', { headers: hdrs }).catch(() => null),
  ]);

  if (uiRes && uiRes.ok) {
    const uj = await uiRes.json().catch(() => ({}));
    name = uj.name || uj.given_name || name;
    email = uj.email || email;
    avatarUrl = uj.picture || avatarUrl;
  }

  if (chRes && chRes.ok) {
    const cj = await chRes.json().catch(() => ({}));
    const item = Array.isArray(cj.items) ? cj.items[0] : null;
    if (item?.snippet) {
      name = item.snippet.title || name || 'YouTube Music';
      handle = item.snippet.customUrl || handle;
      avatarUrl = pickThumbUrl(item.snippet.thumbnails) || avatarUrl;
    }
  }

  const displayName = name || (email && email.includes('@') ? email.split('@')[0] : null) || 'YouTube Music';
  return {
    accountId: 'oauth',
    authUser: '0',
    name: displayName,
    email: email || null,
    avatarUrl: avatarUrl || null,
    channels: [{ id: 'oauth:own', name: displayName, handle: handle || email || null, avatarUrl: avatarUrl || null, brand: false }],
  };
}

async function getBcSession(stub, sid) {
  if (!sid) return null;
  const res = await stub.fetch(`https://analytics.internal/bc/session?sid=${encodeURIComponent(sid)}`);
  if (!res.ok) return null;
  const data = await res.json().catch(() => null);
  return data?.session || null;
}

async function saveBcSession(stub, sid, fields) {
  if (!sid) return;
  await stub.fetch('https://analytics.internal/bc/session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sid, ...fields }),
  });
}

async function ensureValidOAuthToken(stub, sid, sess) {
  if (!sess?.yt_oauth) return null;
  let tok = null;
  try { tok = JSON.parse(sess.yt_oauth); } catch { return null; }
  if (!tok?.access_token) return null;
  const nowSec = Math.floor(Date.now() / 1000);
  if (tok.expires_at && nowSec < Number(tok.expires_at) - 90) return tok;
  if (!tok.refresh_token) return tok;
  try {
    const r = await fetch('https://www.youtube.com/o/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: tok.client_id || YT_TV_CLIENT_ID,
        client_secret: tok.client_secret || YT_TV_CLIENT_SECRET,
        refresh_token: tok.refresh_token,
        grant_type: 'refresh_token',
      }),
    });
    const rj = await r.json().catch(() => ({}));
    if (rj.access_token) {
      tok = {
        ...tok,
        access_token: rj.access_token,
        expires_at: nowSec + Number(rj.expires_in || 3500),
      };
      await saveBcSession(stub, sid, { yt_oauth: JSON.stringify(tok) });
    }
  } catch {}
  return tok;
}

async function buildYtAuthState(stub, sid, refresh = false) {
  const sess = await getBcSession(stub, sid);
  const hasCookie = Boolean(sess?.yt_cookie);
  const oauthTok = !hasCookie ? await ensureValidOAuthToken(stub, sid, sess) : null;
  const hasOAuth = Boolean(oauthTok?.access_token);
  const connected = sess ? Number(sess.yt_connected ?? 1) === 1 : true;

  if (!hasCookie && !hasOAuth) {
    return { browserSignedIn: false, connected, signedIn: false, accounts: [], active: null, problem: null };
  }
  if (!connected) {
    return { browserSignedIn: true, connected: false, signedIn: false, accounts: [], active: null, problem: null };
  }

  let accounts = [];
  let problem = null;
  const nowSec = Math.floor(Date.now() / 1000);
  if (!refresh && sess?.account_cache && nowSec - Number(sess.account_cached_at || 0) < 600) {
    try { accounts = JSON.parse(sess.account_cache) || []; } catch { accounts = []; }
  }

  if (!accounts.length) {
    if (hasCookie) {
      const acc = await readYtCookieAccount(sess.yt_cookie).catch(() => null);
      if (acc) accounts = [acc];
      else problem = 'Cookie session expired';
    } else if (hasOAuth) {
      const acc = await readYtOAuthAccount(oauthTok.access_token).catch(() => null);
      if (acc) accounts = [acc];
      else problem = 'Could not read Google account';
    }
    if (accounts.length) {
      await saveBcSession(stub, sid, { account_cache: JSON.stringify(accounts), account_cached_at: nowSec });
    }
  }

  const allChannels = accounts.flatMap((a) => a.channels || []);
  const selectedId = sess?.yt_selected_channel || '';
  const activeCh = allChannels.find((c) => c.id === selectedId) || allChannels[0] || null;
  const activeAcc = activeCh ? accounts.find((a) => (a.channels || []).some((c) => c.id === activeCh.id)) : null;

  return {
    browserSignedIn: true,
    connected: true,
    signedIn: Boolean(activeCh),
    authMode: hasCookie ? 'cookie' : 'oauth',
    accounts,
    active: activeCh ? { ...activeCh, authUser: activeAcc?.authUser || '0' } : null,
    problem: activeCh ? null : problem,
  };
}

function formatPhoneModel(rawModel, ua, brand) {
  const m = (rawModel || '').trim();
  if (!m || m.toUpperCase() === 'K') return '';
  if (/^SM-/i.test(m)) return `Samsung Galaxy (${m})`;
  if (/^Pixel/i.test(m)) return `Google ${m}`;
  if (/^RMX/i.test(m)) return `Realme (${m})`;
  if (/^CPH/i.test(m)) return /OnePlus/i.test(`${brand || ''} ${ua || ''}`) ? `OnePlus (${m})` : `OPPO / OnePlus (${m})`;
  if (/^(LE|NE|KB|GM|HD|IN|DN|MT|EB|IV|AC|PG|DE|PH)\d{4}/i.test(m)) return `OnePlus (${m})`;
  if (/^(M2|2[1-6]\d{2}|23\d{2}|24\d{2})/i.test(m)) return `Xiaomi / Redmi (${m})`;
  if (/^V2/i.test(m)) return `vivo (${m})`;
  if (/^I2/i.test(m)) return `iQOO (${m})`;
  if (/^(A0|A1)\d{2}/i.test(m)) return `Nothing Phone (${m})`;
  if (/^moto/i.test(m) || /^XT\d/i.test(m)) return `Motorola (${m})`;
  const b = (brand || '').trim();
  if (b && !m.toLowerCase().startsWith(b.toLowerCase())) {
    const prettyBrand = b.charAt(0).toUpperCase() + b.slice(1);
    return `${prettyBrand} (${m})`;
  }
  return m;
}

function isGenericDevice(device) {
  return !device || /^(Android Phone|Phone \(Android\)|Android Tablet|Desktop|Unknown Device)$/i.test(String(device).trim());
}

function pickBetterDevice(existingDevice, incomingDevice, ua) {
  const curRaw = String(existingDevice || '').trim();
  const incRaw = String(incomingDevice || '').trim();
  const cur = formatPhoneModel(curRaw, ua) || curRaw;
  const inc = formatPhoneModel(incRaw, ua) || incRaw;
  if (!inc) return cur;
  if (!cur) return inc;
  if (!isGenericDevice(cur) && isGenericDevice(inc)) return cur;
  return inc;
}

function pickBetterOs(existingOs, incomingOs) {
  const cur = String(existingOs || '').trim();
  const inc = String(incomingOs || '').trim();
  if (!inc || /^Android 0$/i.test(inc)) return cur;
  if (!cur || /^Android 0$/i.test(cur)) return inc;
  if (/^Android\s+\d/i.test(cur) && /^Android$/i.test(inc)) return cur;
  if (/^Windows\s+11$/i.test(cur) && /^Windows\s+10\/11$/i.test(inc)) return cur;
  return inc;
}

function parseUserAgent(ua) {
  const s = ua || '';
  let os = 'Unknown OS';
  let device = 'Desktop';
  let browser = 'Unknown Browser';

  if (/android/i.test(s)) {
    const isReduced = /Android\s+10;\s*K\b/i.test(s);
    const m = s.match(/Android\s+([0-9.]+)/i);
    os = isReduced ? 'Android' : (m ? `Android ${m[1]}` : 'Android');
    const modelMatch = s.match(/Android\s+[^;)]+;\s*([^;)]+?)(?:\s+Build\/|;|\))/i);
    const rawModel = modelMatch ? modelMatch[1].trim() : '';
    const prettyModel = formatPhoneModel(rawModel, s);
    if (prettyModel && !/wv|mobile/i.test(rawModel)) {
      device = prettyModel;
    } else {
      device = /tablet|ipad|sm-t|tab/i.test(s) ? 'Android Tablet' : 'Android Phone';
    }
  } else if (/iphone/i.test(s)) {
    const m = s.match(/OS\s+([0-9_]+)/i);
    os = m ? `iOS ${m[1].replace(/_/g, '.')}` : 'iOS';
    device = 'Apple iPhone';
  } else if (/ipad/i.test(s)) {
    const m = s.match(/OS\s+([0-9_]+)/i);
    os = m ? `iPadOS ${m[1].replace(/_/g, '.')}` : 'iPadOS';
    device = 'Apple iPad';
  } else if (/windows nt/i.test(s)) {
    os = /Windows NT 10\.0/i.test(s) ? 'Windows 10/11' : 'Windows';
    device = 'Windows PC';
  } else if (/mac os x|macintosh/i.test(s)) {
    const m = s.match(/Mac OS X\s+([0-9_]+)/i);
    os = m ? `macOS ${m[1].replace(/_/g, '.')}` : 'macOS';
    device = 'Apple Mac';
  } else if (/cros/i.test(s)) {
    os = 'ChromeOS';
    device = 'Chromebook';
  } else if (/linux/i.test(s)) {
    os = 'Linux';
    device = 'Linux PC';
  } else if (/bot|crawler|spider|headless|googlebot|bingbot|curl|wget|python/i.test(s)) {
    os = 'Bot / Script';
    device = 'Automated';
  }

  if (/Brave/i.test(s)) browser = 'Brave';
  else if (/EdgA?|Edg\//i.test(s)) browser = 'Edge';
  else if (/OPR\/|Opera/i.test(s)) browser = 'Opera';
  else if (/SamsungBrowser/i.test(s)) browser = 'Samsung Internet';
  else if (/UCBrowser/i.test(s)) browser = 'UC Browser';
  else if (/CriOS|Chrome\//i.test(s)) browser = 'Chrome';
  else if (/FxiOS|Firefox\//i.test(s)) browser = 'Firefox';
  else if (/Safari\//i.test(s) && !/Chrome|Chromium/i.test(s)) browser = 'Safari';
  else if (/Googlebot/i.test(s)) browser = 'Googlebot';

  return { device, os, browser };
}

function getProvidedKey(request) {
  const xKey = request.headers.get('X-Admin-Key');
  if (xKey) return xKey.trim();
  const auth = request.headers.get('Authorization') || '';
  if (auth.toLowerCase().startsWith('bearer ')) return auth.slice(7).trim();
  return '';
}

function isAuthorized(request, env) {
  const expected = (env.ADMIN_SECRET_KEY || DEFAULT_ADMIN_KEY).trim();
  const provided = getProvidedKey(request);
  return Boolean(provided) && provided === expected;
}

export class SiteAnalytics extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS visits (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          session_id TEXT NOT NULL,
          visitor_id TEXT NOT NULL DEFAULT '',
          app_install_id TEXT NOT NULL DEFAULT '',
          listener_name TEXT NOT NULL DEFAULT '',
          ip TEXT NOT NULL DEFAULT '',
          country TEXT NOT NULL DEFAULT '',
          city TEXT NOT NULL DEFAULT '',
          region TEXT NOT NULL DEFAULT '',
          isp TEXT NOT NULL DEFAULT '',
          timezone TEXT NOT NULL DEFAULT '',
          device TEXT NOT NULL DEFAULT '',
          os TEXT NOT NULL DEFAULT '',
          browser TEXT NOT NULL DEFAULT '',
          screen TEXT NOT NULL DEFAULT '',
          referrer TEXT NOT NULL DEFAULT '',
          page_path TEXT NOT NULL DEFAULT '/',
          host TEXT NOT NULL DEFAULT '',
          user_agent TEXT NOT NULL DEFAULT '',
          first_seen_at TEXT NOT NULL,
          last_seen_at TEXT NOT NULL,
          page_views INTEGER NOT NULL DEFAULT 1,
          downloaded INTEGER NOT NULL DEFAULT 0,
          downloaded_at TEXT NOT NULL DEFAULT '',
          download_file TEXT NOT NULL DEFAULT '',
          download_count INTEGER NOT NULL DEFAULT 0
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_visits_session ON visits(session_id);
        CREATE INDEX IF NOT EXISTS idx_visits_visitor ON visits(visitor_id);
        CREATE INDEX IF NOT EXISTS idx_visits_last_seen ON visits(last_seen_at DESC);
      `);
      try {
        this.ctx.storage.sql.exec("ALTER TABLE visits ADD COLUMN listener_name TEXT NOT NULL DEFAULT ''");
      } catch {
        // Column already exists on fresh tables
      }
      try {
        this.ctx.storage.sql.exec("ALTER TABLE visits ADD COLUMN app_install_id TEXT NOT NULL DEFAULT ''");
      } catch {
        // Column already exists on fresh tables
      }
      this.ctx.storage.sql.exec('CREATE INDEX IF NOT EXISTS idx_visits_app_install ON visits(app_install_id);');
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS bc_sessions (
          sid TEXT PRIMARY KEY,
          yt_oauth TEXT NOT NULL DEFAULT '',
          yt_cookie TEXT NOT NULL DEFAULT '',
          yt_connected INTEGER NOT NULL DEFAULT 1,
          yt_selected_channel TEXT NOT NULL DEFAULT '',
          account_cache TEXT NOT NULL DEFAULT '',
          account_cached_at INTEGER NOT NULL DEFAULT 0,
          updated_at TEXT NOT NULL DEFAULT ''
        );
      `);
      this.mergeDuplicateVisitors();
    });
  }

  mergeDuplicateVisitors() {
    const sql = this.ctx.storage.sql;
    const rows = [...sql.exec('SELECT * FROM visits ORDER BY last_seen_at DESC, id DESC')];
    if (!rows.length) return;

    const groups = new Map();
    for (const row of rows) {
      const vid = String(row.visitor_id || '').trim();
      const key = vid
        ? `v:${vid}`
        : (row.ip
          ? `f:${row.ip}|${row.device}|${row.browser}|${row.screen}`
          : `s:${row.session_id}`);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(row);
    }

    for (const group of groups.values()) {
      const keeper = group[0];
      const oldestFirst = [...group].reverse();

      let firstSeen = keeper.first_seen_at || keeper.last_seen_at;
      let totalViews = 0;
      let anyDownloaded = false;
      let earliestDlAt = '';
      let bestDlFile = '';
      let bestAppInstallId = '';
      let bestName = '';
      let bestIp = '';
      let bestCountry = '';
      let bestCity = '';
      let bestRegion = '';
      let bestIsp = '';
      let bestTz = '';
      let bestDevice = '';
      let bestOs = '';
      let bestBrowser = '';
      let bestScreen = '';
      let bestReferrer = '';

      for (const r of oldestFirst) {
        if (r.first_seen_at && (!firstSeen || r.first_seen_at < firstSeen)) firstSeen = r.first_seen_at;
        totalViews += Math.max(1, Number(r.page_views || 1));
        if (Number(r.downloaded) === 1) {
          anyDownloaded = true;
          if (r.downloaded_at && (!earliestDlAt || r.downloaded_at < earliestDlAt)) earliestDlAt = r.downloaded_at;
          if (r.download_file) bestDlFile = r.download_file;
        }
        bestDevice = pickBetterDevice(bestDevice, r.device, r.user_agent);
        bestOs = pickBetterOs(bestOs, r.os);
      }

      for (const r of group) {
        if (!bestAppInstallId && r.app_install_id) bestAppInstallId = r.app_install_id;
        if (!bestName && r.listener_name) bestName = r.listener_name;
        if (!bestIp && r.ip) bestIp = r.ip;
        if (!bestCountry && r.country) bestCountry = r.country;
        if (!bestCity && r.city) bestCity = r.city;
        if (!bestRegion && r.region) bestRegion = r.region;
        if (!bestIsp && r.isp) bestIsp = r.isp;
        if (!bestTz && r.timezone) bestTz = r.timezone;
        if (!bestBrowser && r.browser) bestBrowser = r.browser;
        if (!bestScreen && r.screen) bestScreen = r.screen;
        if (!bestReferrer && r.referrer) bestReferrer = r.referrer;
      }

      const needsUpdate =
        group.length > 1 ||
        bestDevice !== keeper.device ||
        bestOs !== keeper.os ||
        (anyDownloaded && Number(keeper.downloaded) !== 1);

      if (needsUpdate) {
        sql.exec(
          `UPDATE visits
           SET app_install_id = ?,
               listener_name = ?,
               ip = ?,
               country = ?,
               city = ?,
               region = ?,
               isp = ?,
               timezone = ?,
               device = ?,
               os = ?,
               browser = ?,
               screen = ?,
               referrer = ?,
               first_seen_at = ?,
               page_views = ?,
               downloaded = ?,
               downloaded_at = ?,
               download_file = ?,
               download_count = ?
           WHERE id = ?`,
          bestAppInstallId,
          bestName,
          bestIp,
          bestCountry,
          bestCity,
          bestRegion,
          bestIsp,
          bestTz,
          bestDevice,
          bestOs,
          bestBrowser,
          bestScreen,
          bestReferrer,
          firstSeen,
          totalViews,
          anyDownloaded ? 1 : 0,
          anyDownloaded ? earliestDlAt : '',
          anyDownloaded ? bestDlFile : '',
          anyDownloaded ? 1 : 0,
          keeper.id
        );
        for (let i = 1; i < group.length; i++) {
          sql.exec('DELETE FROM visits WHERE id = ?', group[i].id);
        }
      }
    }
  }

  async fetch(request) {
    const url = new URL(request.url);
    const sql = this.ctx.storage.sql;

    if (request.method === 'POST' && url.pathname === '/track') {
      const p = await request.json().catch(() => ({}));
      const now = new Date().toISOString();
      const sessionId = String(p.sessionId || '').slice(0, 80) || crypto.randomUUID();
      const visitorId = String(p.visitorId || '').slice(0, 80);
      const source = String(p.source || '').trim();
      const appInstallId = String(p.appInstallId || '').trim().slice(0, 80);
      const appVersion = String(p.appVersion || '').trim().slice(0, 32);
      const isAndroidApp = source === 'android_app';
      const listenerName = String(p.listenerName || '').trim().slice(0, 80);
      const ip = String(p.ip || '').slice(0, 80);
      const country = String(p.country || '').slice(0, 80);
      const city = String(p.city || '').slice(0, 80);
      const region = String(p.region || '').slice(0, 80);
      const isp = String(p.isp || '').slice(0, 120);
      const timezone = String(p.timezone || p.tz || '').slice(0, 80);
      const device = String(p.device || '').slice(0, 100);
      const os = String(p.os || '').slice(0, 80);
      const browser = String(p.browser || '').slice(0, 80);
      const screen = String(p.screen || '').slice(0, 40);
      const referrer = String(p.referrer || '').slice(0, 300);
      const pagePath = String(p.pagePath || '/').slice(0, 200);
      const host = String(p.host || '').slice(0, 120);
      const userAgent = String(p.userAgent || '').slice(0, 400);
      const rawEvent = String(p.event || 'visit');
      const eventType = isAndroidApp
        ? 'download'
        : (rawEvent === 'download' ? 'download' : rawEvent === 'name' ? 'name' : 'visit');
      const downloadFile = String(
        p.downloadFile || (isAndroidApp && appVersion ? `BitRiff-v${appVersion}.apk (In-App)` : 'BitRiff-v1.17.apk')
      ).slice(0, 140);

      let existing = null;
      if (isAndroidApp && appInstallId) {
        existing = [...sql.exec(
          'SELECT * FROM visits WHERE app_install_id = ? ORDER BY last_seen_at DESC, id DESC LIMIT 1',
          appInstallId
        )][0] || null;
        if (!existing) {
          existing = [...sql.exec(
            'SELECT * FROM visits WHERE visitor_id = ? LIMIT 1',
            `app:${appInstallId}`
          )][0] || null;
        }
        if (!existing && ip) {
          const byIp = [...sql.exec(
            `SELECT * FROM visits
             WHERE ip = ? AND downloaded = 1 AND app_install_id = ''
               AND (os LIKE '%Android%' OR device LIKE '%Android%' OR device LIKE '%Phone%' OR device LIKE 'vivo%' OR device LIKE 'Samsung%' OR device LIKE 'Google%' OR device LIKE 'Realme%' OR device LIKE 'OPPO%' OR device LIKE 'OnePlus%' OR device LIKE 'Xiaomi%' OR device LIKE 'iQOO%' OR device LIKE 'Nothing%' OR device LIKE 'Motorola%')
             ORDER BY CASE WHEN listener_name = '' THEN 0 ELSE 1 END, last_seen_at DESC, id DESC LIMIT 2`,
            ip
          )];
          if (byIp.length && (byIp[0].listener_name === '' || !listenerName || byIp[0].listener_name.toLowerCase() === listenerName.toLowerCase())) {
            existing = byIp[0];
          }
        }
        if (!existing && city && isp) {
          const unclaimedCity = [...sql.exec(
            `SELECT * FROM visits
             WHERE downloaded = 1 AND listener_name = '' AND app_install_id = ''
               AND city = ? AND isp = ?
               AND (os LIKE '%Android%' OR device LIKE '%Android%' OR device LIKE '%Phone%')
             ORDER BY last_seen_at DESC, id DESC LIMIT 2`,
            city,
            isp
          )];
          if (unclaimedCity.length === 1) {
            existing = unclaimedCity[0];
          }
        }
      }
      if (!existing && visitorId) {
        existing = [...sql.exec(
          'SELECT * FROM visits WHERE visitor_id = ? ORDER BY downloaded DESC, last_seen_at DESC, id DESC LIMIT 1',
          visitorId
        )][0] || null;
      }
      if (!existing && sessionId) {
        existing = [...sql.exec('SELECT * FROM visits WHERE session_id = ? LIMIT 1', sessionId)][0] || null;
      }
      if (!existing && !visitorId && !isAndroidApp && ip) {
        existing = [...sql.exec(
          `SELECT * FROM visits
           WHERE visitor_id = '' AND ip = ? AND device = ? AND browser = ? AND screen = ?
           ORDER BY downloaded DESC, last_seen_at DESC, id DESC LIMIT 1`,
          ip,
          device,
          browser,
          screen
        )][0] || null;
      }

      const finalVisitorId = visitorId || (isAndroidApp && appInstallId ? `app:${appInstallId}` : '');

      if (!existing) {
        sql.exec(
          `INSERT INTO visits (
            session_id, visitor_id, app_install_id, listener_name, ip, country, city, region, isp, timezone,
            device, os, browser, screen, referrer, page_path, host, user_agent,
            first_seen_at, last_seen_at, page_views, downloaded, downloaded_at, download_file, download_count
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          sessionId,
          finalVisitorId,
          appInstallId,
          listenerName,
          ip,
          country,
          city,
          region,
          isp,
          timezone,
          device,
          os,
          isAndroidApp ? (browser || 'BitRiff Android App') : browser,
          screen,
          referrer || (isAndroidApp ? 'BitRiff Android App' : ''),
          pagePath,
          host,
          userAgent,
          now,
          now,
          1,
          eventType === 'download' ? 1 : 0,
          eventType === 'download' ? now : '',
          eventType === 'download' ? downloadFile : '',
          eventType === 'download' ? 1 : 0
        );
        sql.exec('DELETE FROM visits WHERE id NOT IN (SELECT id FROM visits ORDER BY id DESC LIMIT 5000)');
        return Response.json({
          ok: true,
          sessionId,
          visitorId: finalVisitorId,
          appInstallId,
          event: eventType,
          downloaded: eventType === 'download',
          timestamp: now,
        });
      }

      const wasDownloaded = Number(existing.downloaded) === 1;
      const nextDownloaded = (wasDownloaded || eventType === 'download') ? 1 : 0;
      const nextDownloadedAt = existing.downloaded_at || (eventType === 'download' ? now : '');
      const nextDownloadFile = existing.download_file || (eventType === 'download' ? downloadFile : '');
      const nextDownloadCount = wasDownloaded
        ? Number(existing.download_count || 1)
        : (eventType === 'download' ? 1 : Number(existing.download_count || 0));
      const nextPageViews = Number(existing.page_views || 1) + (!isAndroidApp && eventType === 'visit' ? 1 : 0);
      const nextDevice = isAndroidApp && !isGenericDevice(device)
        ? device
        : pickBetterDevice(existing.device, device, userAgent || existing.user_agent);
      const nextOs = isAndroidApp && /^Android\s+\d/i.test(os)
        ? os
        : pickBetterOs(existing.os, os);
      const nextBrowser = isAndroidApp
        ? (existing.browser || browser || 'BitRiff Android App')
        : (browser || existing.browser || '');

      sql.exec(
        `UPDATE visits
         SET visitor_id = ?,
             app_install_id = ?,
             listener_name = ?,
             ip = ?,
             country = ?,
             city = ?,
             region = ?,
             isp = ?,
             timezone = ?,
             device = ?,
             os = ?,
             browser = ?,
             screen = ?,
             referrer = ?,
             page_path = ?,
             host = ?,
             user_agent = ?,
             last_seen_at = ?,
             page_views = ?,
             downloaded = ?,
             downloaded_at = ?,
             download_file = ?,
             download_count = ?
         WHERE id = ?`,
        existing.visitor_id || finalVisitorId,
        appInstallId || existing.app_install_id || '',
        listenerName || existing.listener_name || '',
        ip || existing.ip || '',
        country || existing.country || '',
        city || existing.city || '',
        region || existing.region || '',
        isp || existing.isp || '',
        timezone || existing.timezone || '',
        nextDevice,
        nextOs,
        nextBrowser,
        screen || existing.screen || '',
        existing.referrer || referrer || '',
        isAndroidApp ? (existing.page_path || '/') : (pagePath || existing.page_path || '/'),
        host || existing.host || '',
        userAgent || existing.user_agent || '',
        now,
        nextPageViews,
        nextDownloaded,
        nextDownloadedAt,
        nextDownloadFile,
        nextDownloadCount,
        existing.id
      );

      sql.exec('DELETE FROM visits WHERE id NOT IN (SELECT id FROM visits ORDER BY id DESC LIMIT 5000)');
      return Response.json({
        ok: true,
        sessionId: existing.session_id,
        visitorId: existing.visitor_id || finalVisitorId,
        appInstallId: appInstallId || existing.app_install_id || '',
        matchedExisting: true,
        event: eventType,
        downloaded: nextDownloaded === 1,
        timestamp: now,
      });
    }

    if (request.method === 'GET' && url.pathname === '/stats') {
      const totals = [...sql.exec(`
        SELECT
          COUNT(*) AS totalVisits,
          COUNT(*) AS uniqueVisitors,
          COALESCE(SUM(CASE WHEN downloaded = 1 THEN 1 ELSE 0 END), 0) AS totalDownloads,
          COALESCE(SUM(page_views), 0) AS totalPageViews
        FROM visits
      `)][0] || { totalVisits: 0, uniqueVisitors: 0, totalDownloads: 0, totalPageViews: 0 };

      const todayPrefix = new Date().toISOString().slice(0, 10) + '%';
      const todayRow = [...sql.exec(`
        SELECT
          COUNT(CASE WHEN last_seen_at LIKE ? THEN 1 END) AS todayVisits,
          COALESCE(SUM(CASE WHEN downloaded = 1 AND downloaded_at LIKE ? THEN 1 ELSE 0 END), 0) AS todayDownloads
        FROM visits
      `, todayPrefix, todayPrefix)][0] || { todayVisits: 0, todayDownloads: 0 };

      const rows = [...sql.exec(`
        SELECT
          id, session_id, visitor_id, listener_name, ip, country, city, region, isp, timezone,
          device, os, browser, screen, referrer, page_path, host,
          first_seen_at, last_seen_at, page_views, downloaded, downloaded_at, download_file, download_count
        FROM visits
        ORDER BY last_seen_at DESC, id DESC
        LIMIT 300
      `)];

      return Response.json({
        ok: true,
        serverTime: new Date().toISOString(),
        summary: {
          totalVisits: Number(totals.totalVisits || 0),
          uniqueVisitors: Number(totals.uniqueVisitors || 0),
          totalDownloads: Number(totals.totalDownloads || 0),
          notDownloaded: Math.max(0, Number(totals.totalVisits || 0) - Number(totals.totalDownloads || 0)),
          totalPageViews: Number(totals.totalPageViews || 0),
          todayVisits: Number(todayRow.todayVisits || 0),
          todayDownloads: Number(todayRow.todayDownloads || 0),
        },
        visits: rows,
      });
    }

    if (request.method === 'DELETE' && url.pathname === '/logs') {
      sql.exec('DELETE FROM visits');
      return Response.json({ ok: true, cleared: true });
    }

    if (url.pathname === '/bc/session' && request.method === 'GET') {
      const sid = (url.searchParams.get('sid') || '').trim();
      if (!sid) return Response.json({ ok: true, session: null });
      const row = [...sql.exec('SELECT * FROM bc_sessions WHERE sid = ? LIMIT 1', sid)][0] || null;
      return Response.json({ ok: true, session: row });
    }

    if (url.pathname === '/bc/session' && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const sid = String(body.sid || '').trim();
      if (!sid) return Response.json({ ok: false, error: 'Missing sid' }, { status: 400 });
      const now = new Date().toISOString();
      const existing = [...sql.exec('SELECT * FROM bc_sessions WHERE sid = ? LIMIT 1', sid)][0] || null;
      const yt_oauth = body.yt_oauth !== undefined ? String(body.yt_oauth || '') : (existing?.yt_oauth || '');
      const yt_cookie = body.yt_cookie !== undefined ? String(body.yt_cookie || '') : (existing?.yt_cookie || '');
      const yt_connected = body.yt_connected !== undefined ? (body.yt_connected ? 1 : 0) : Number(existing?.yt_connected ?? 1);
      const yt_selected_channel = body.yt_selected_channel !== undefined ? String(body.yt_selected_channel || '') : (existing?.yt_selected_channel || '');
      const account_cache = body.account_cache !== undefined ? String(body.account_cache || '') : (existing?.account_cache || '');
      const account_cached_at = body.account_cached_at !== undefined ? Number(body.account_cached_at || 0) : Number(existing?.account_cached_at || 0);
      sql.exec(
        `INSERT INTO bc_sessions (sid, yt_oauth, yt_cookie, yt_connected, yt_selected_channel, account_cache, account_cached_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(sid) DO UPDATE SET
           yt_oauth = excluded.yt_oauth,
           yt_cookie = excluded.yt_cookie,
           yt_connected = excluded.yt_connected,
           yt_selected_channel = excluded.yt_selected_channel,
           account_cache = excluded.account_cache,
           account_cached_at = excluded.account_cached_at,
           updated_at = excluded.updated_at`,
        sid,
        yt_oauth,
        yt_cookie,
        yt_connected,
        yt_selected_channel,
        account_cache,
        account_cached_at,
        now,
      );
      return Response.json({ ok: true });
    }

    return new Response('Not found', { status: 404 });
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const cors = corsHeadersFor(request);

    if (url.pathname.startsWith('/api/site-')) {
      if (request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: cors });
      }

      if (url.pathname === '/api/site-track' && request.method === 'POST') {
        let payload = {};
        try {
          const text = await request.text();
          if (text) payload = JSON.parse(text);
        } catch {
          payload = {};
        }

        const ua = request.headers.get('User-Agent') || '';
        const parsedUa = parseUserAgent(ua);
        const cf = request.cf || {};
        const ip = request.headers.get('CF-Connecting-IP') || '';

        const chModel = formatPhoneModel(request.headers.get('Sec-CH-UA-Model')?.replace(/"/g, '').trim() || '', ua, '');
        const chPlatform = request.headers.get('Sec-CH-UA-Platform')?.replace(/"/g, '').trim() || '';
        const chVer = request.headers.get('Sec-CH-UA-Platform-Version')?.replace(/"/g, '').trim() || '';

        const rawClientModel = String(payload.deviceModel || '').trim();
        const rawClientBrand = String(payload.deviceBrand || '').trim();
        const clientModel = formatPhoneModel(rawClientModel, ua, rawClientBrand) || rawClientModel;
        const bestDevice = String(clientModel || chModel || parsedUa.device).trim();
        const clientOs = String(payload.osVersion || '').trim();
        const headerOs = chPlatform ? `${chPlatform}${chVer && chVer !== '0.0.0' ? ` ${chVer.split('.')[0]}` : ''}` : '';
        const bestOs = String(
          (clientOs && clientOs !== 'Android 0' ? clientOs : '') || headerOs || parsedUa.os
        ).trim();
        const bestBrowser = String(
          payload.browserName || (payload.source === 'android_app' ? '' : parsedUa.browser)
        ).trim();

        const id = env.ANALYTICS.idFromName('bitriff-global');
        const stub = env.ANALYTICS.get(id);
        const res = await stub.fetch('https://analytics.internal/track', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...payload,
            ip,
            country: cf.country || '',
            city: cf.city || '',
            region: cf.region || '',
            isp: cf.asOrganization || '',
            timezone: payload.tz || cf.timezone || '',
            device: bestDevice,
            os: bestOs,
            browser: bestBrowser,
            userAgent: ua,
          }),
        });
        const data = await res.json().catch(() => ({ ok: true }));
        return Response.json(data, { status: 200, headers: cors });
      }

      if (url.pathname === '/api/site-admin/verify' && request.method === 'POST') {
        if (!isAuthorized(request, env)) {
          return Response.json({ ok: false, error: 'Invalid admin key' }, { status: 401, headers: cors });
        }
        return Response.json({ ok: true, adminName: env.ADMIN_NAME || 'Lalit' }, { status: 200, headers: cors });
      }

      if (url.pathname === '/api/site-admin/stats' && request.method === 'GET') {
        if (!isAuthorized(request, env)) {
          return Response.json({ ok: false, error: 'Unauthorized' }, { status: 401, headers: cors });
        }
        const id = env.ANALYTICS.idFromName('bitriff-global');
        const stub = env.ANALYTICS.get(id);
        const res = await stub.fetch('https://analytics.internal/stats');
        const body = await res.text();
        return new Response(body, {
          status: res.status,
          headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cors },
        });
      }

      if (url.pathname === '/api/site-admin/logs' && request.method === 'DELETE') {
        if (!isAuthorized(request, env)) {
          return Response.json({ ok: false, error: 'Unauthorized' }, { status: 401, headers: cors });
        }
        const id = env.ANALYTICS.idFromName('bitriff-global');
        const stub = env.ANALYTICS.get(id);
        const res = await stub.fetch('https://analytics.internal/logs', { method: 'DELETE' });
        const body = await res.text();
        return new Response(body, {
          status: res.status,
          headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors },
        });
      }

      return Response.json({ ok: false, error: 'Unknown endpoint' }, { status: 404, headers: cors });
    }

    if (url.pathname.startsWith('/api/bc/')) {
      if (request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: cors });
      }
      const doId = env.ANALYTICS.idFromName('bitriff-global');
      const stub = env.ANALYTICS.get(doId);
      const replyBc = (payload, sidToAttach = '', status = 200) => {
        const hdrs = attachBcSid(
          { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cors },
          sidToAttach,
          url,
        );
        return new Response(JSON.stringify(payload), { status, headers: hdrs });
      };

      if (url.pathname === '/api/bc/auth/yt/web_login/start' && request.method === 'POST') {
        const { sid } = getBcSid(request, false);
        return replyBc({ ok: false, supported: false, mode: 'device_oauth' }, sid);
      }

      if (url.pathname === '/api/bc/auth/yt/web_login/cancel' && request.method === 'POST') {
        return replyBc({ ok: true });
      }

      if (url.pathname === '/api/bc/auth/yt/device/start' && request.method === 'POST') {
        const { sid } = getBcSid(request, true);
        try {
          const r = await fetch('https://www.youtube.com/o/oauth2/device/code', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              client_id: YT_TV_CLIENT_ID,
              scope: 'http://gdata.youtube.com https://www.googleapis.com/auth/youtube-paid-content https://www.googleapis.com/auth/userinfo.profile https://www.googleapis.com/auth/userinfo.email',
              device_id: sid,
              device_model: 'ytlr::',
            }),
          });
          const rj = await r.json().catch(() => ({}));
          if (!r.ok || !rj.device_code || !rj.user_code) {
            return replyBc({ ok: false, error: rj.error_description || `Google HTTP ${r.status}` }, sid, 502);
          }
          const verificationUrl = rj.verification_url || 'https://www.google.com/device';
          const verificationUrlComplete = `${verificationUrl}?user_code=${encodeURIComponent(rj.user_code)}`;
          return replyBc({ ok: true, ...rj, verification_url: verificationUrl, verification_url_complete: verificationUrlComplete }, sid);
        } catch (err) {
          return replyBc({ ok: false, error: err instanceof Error ? err.message : 'Network error' }, sid, 502);
        }
      }

      if (url.pathname === '/api/bc/auth/yt/device/poll' && request.method === 'POST') {
        const { sid } = getBcSid(request, true);
        const body = await request.json().catch(() => ({}));
        const deviceCode = String(body.device_code || '').trim();
        if (!deviceCode) return replyBc({ ok: false, error: 'Missing device_code' }, sid, 400);
        try {
          const r = await fetch('https://www.youtube.com/o/oauth2/token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              client_id: YT_TV_CLIENT_ID,
              client_secret: YT_TV_CLIENT_SECRET,
              code: deviceCode,
              grant_type: 'http://oauth.net/grant_type/device/1.0',
            }),
          });
          const rj = await r.json().catch(() => ({}));
          if (rj.error) {
            if (rj.error === 'authorization_pending' || rj.error === 'slow_down') {
              return replyBc({ ok: false, pending: true, error: rj.error }, sid);
            }
            return replyBc({ ok: false, pending: false, error: rj.error_description || rj.error }, sid);
          }
          if (!rj.access_token) {
            return replyBc({ ok: false, pending: false, error: 'Missing access token' }, sid);
          }
          const nowSec = Math.floor(Date.now() / 1000);
          const tok = {
            access_token: rj.access_token,
            refresh_token: rj.refresh_token || '',
            expires_at: nowSec + Number(rj.expires_in || 3500),
            client_id: YT_TV_CLIENT_ID,
            client_secret: YT_TV_CLIENT_SECRET,
          };
          await saveBcSession(stub, sid, {
            yt_oauth: JSON.stringify(tok),
            yt_cookie: '',
            yt_connected: true,
            yt_selected_channel: 'oauth:own',
            account_cache: '',
            account_cached_at: 0,
          });
          const state = await buildYtAuthState(stub, sid, true);
          return replyBc({ ok: true, state }, sid);
        } catch (err) {
          return replyBc({ ok: false, error: err instanceof Error ? err.message : 'Network error' }, sid, 502);
        }
      }

      if (url.pathname === '/api/bc/auth/yt/state') {
        const { sid } = getBcSid(request, false);
        const body = request.method === 'POST' ? await request.json().catch(() => ({})) : {};
        if (!sid) {
          return replyBc({ browserSignedIn: false, connected: true, signedIn: false, accounts: [], active: null, problem: null });
        }
        const state = await buildYtAuthState(stub, sid, Boolean(body.refresh));
        return replyBc(state, sid);
      }

      if (url.pathname === '/api/bc/auth/yt/connect' && request.method === 'POST') {
        const { sid } = getBcSid(request, true);
        const body = await request.json().catch(() => ({}));
        const cookieStr = extractCookieHeader(body.cookie || '');
        if (!cookieStr) return replyBc({ ok: false, error: 'Paste a valid music.youtube.com Cookie header or Copy as cURL.' }, sid, 400);
        const acc = await readYtCookieAccount(cookieStr).catch(() => null);
        if (!acc) return replyBc({ ok: false, error: 'Could not verify that YouTube Music Cookie.' }, sid, 400);
        await saveBcSession(stub, sid, {
          yt_cookie: cookieStr,
          yt_oauth: '',
          yt_connected: true,
          yt_selected_channel: '0:own',
          account_cache: JSON.stringify([acc]),
          account_cached_at: Math.floor(Date.now() / 1000),
        });
        const state = await buildYtAuthState(stub, sid, false);
        return replyBc({ ok: true, state }, sid);
      }

      if (url.pathname === '/api/bc/auth/yt/select_channel' && request.method === 'POST') {
        const { sid } = getBcSid(request, true);
        const body = await request.json().catch(() => ({}));
        await saveBcSession(stub, sid, { yt_selected_channel: String(body.channelId || '') });
        const state = await buildYtAuthState(stub, sid, false);
        return replyBc(state, sid);
      }

      if (url.pathname === '/api/bc/auth/yt/connected' && request.method === 'POST') {
        const { sid } = getBcSid(request, true);
        const body = await request.json().catch(() => ({}));
        const connected = Boolean(body.connected);
        await saveBcSession(stub, sid, { yt_connected: connected });
        const state = await buildYtAuthState(stub, sid, connected);
        return replyBc(state, sid);
      }

      if ((url.pathname === '/api/bc/auth/yt/remove_account' || url.pathname === '/api/bc/auth/yt/disconnect') && request.method === 'POST') {
        const { sid } = getBcSid(request, false);
        if (sid) {
          await saveBcSession(stub, sid, {
            yt_oauth: '',
            yt_cookie: '',
            yt_connected: true,
            yt_selected_channel: '',
            account_cache: '',
            account_cached_at: 0,
          });
        }
        const state = sid
          ? await buildYtAuthState(stub, sid, true)
          : { browserSignedIn: false, connected: true, signedIn: false, accounts: [], active: null, problem: null };
        return replyBc(url.pathname.endsWith('/disconnect') ? state : { ok: true, state }, sid);
      }

      if (url.pathname === '/api/bc/auth/yt/oauth_library' && request.method === 'GET') {
        const { sid } = getBcSid(request, false);
        const sess = await getBcSession(stub, sid);
        const tok = await ensureValidOAuthToken(stub, sid, sess);
        if (!tok?.access_token) return replyBc({ ok: false, playlists: [], liked: [] }, sid);
        const hdrs = { Authorization: `Bearer ${tok.access_token}` };
        const [plRes, lkRes] = await Promise.all([
          fetch('https://www.googleapis.com/youtube/v3/playlists?part=snippet,contentDetails&mine=true&maxResults=50', { headers: hdrs }).catch(() => null),
          fetch('https://www.googleapis.com/youtube/v3/videos?part=snippet,contentDetails&myRating=like&maxResults=50', { headers: hdrs }).catch(() => null),
        ]);
        const playlists = [];
        const liked = [];
        if (plRes && plRes.ok) {
          const pj = await plRes.json().catch(() => ({}));
          for (const it of pj.items || []) {
            const sn = it.snippet || {};
            const count = Number(it.contentDetails?.itemCount || 0);
            playlists.push({
              id: it.id,
              title: sn.title || 'Playlist',
              subtitle: `Playlist • ${count} ${count === 1 ? 'track' : 'tracks'}`,
              thumbnailUrl: pickThumbUrl(sn.thumbnails),
              author: sn.channelTitle || null,
            });
          }
        }
        if (lkRes && lkRes.ok) {
          const lj = await lkRes.json().catch(() => ({}));
          for (const it of lj.items || []) {
            const sn = it.snippet || {};
            liked.push({
              videoId: it.id,
              title: sn.title || 'Track',
              artist: cleanChannelArtist(sn.channelTitle),
              durationSec: parseIsoDurationSec(it.contentDetails?.duration),
              thumbnailUrl: pickThumbUrl(sn.thumbnails),
            });
          }
        }
        return replyBc({ ok: true, playlists, liked }, sid);
      }

      if (url.pathname === '/api/bc/auth/yt/oauth_playlist' && request.method === 'GET') {
        const { sid } = getBcSid(request, false);
        const sess = await getBcSession(stub, sid);
        const tok = await ensureValidOAuthToken(stub, sid, sess);
        if (!tok?.access_token) return replyBc({ ok: false, error: 'Not signed in' }, sid, 401);
        const hdrs = { Authorization: `Bearer ${tok.access_token}` };
        const rawId = (url.searchParams.get('id') || '').trim();
        if (!rawId) return replyBc({ ok: false, error: 'Missing id' }, sid, 400);

        if (rawId === 'VLLM' || rawId === 'LM') {
          const r = await fetch('https://www.googleapis.com/youtube/v3/videos?part=snippet,contentDetails&myRating=like&maxResults=50', { headers: hdrs }).catch(() => null);
          const lj = r && r.ok ? await r.json().catch(() => ({})) : {};
          const tracks = (lj.items || []).map((it) => {
            const sn = it.snippet || {};
            return {
              videoId: it.id,
              title: sn.title || 'Track',
              artist: cleanChannelArtist(sn.channelTitle),
              channelId: sn.channelId || null,
              durationSec: parseIsoDurationSec(it.contentDetails?.duration),
              thumbnailUrl: pickThumbUrl(sn.thumbnails),
            };
          });
          return replyBc({
            ok: true,
            id: 'VLLM',
            title: 'Liked Music',
            subtitle: 'Playlist • Your Liked Music',
            meta: `${tracks.length} ${tracks.length === 1 ? 'song' : 'songs'}`,
            thumbnail: tracks[0]?.thumbnailUrl || null,
            tracks,
          }, sid);
        }

        const plId = rawId.replace(/^VL/, '');
        const [metaRes, itemsRes] = await Promise.all([
          fetch(`https://www.googleapis.com/youtube/v3/playlists?part=snippet,contentDetails&id=${encodeURIComponent(plId)}`, { headers: hdrs }).catch(() => null),
          fetch(`https://www.googleapis.com/youtube/v3/playlistItems?part=snippet,contentDetails&maxResults=50&playlistId=${encodeURIComponent(plId)}`, { headers: hdrs }).catch(() => null),
        ]);
        const metaJson = metaRes && metaRes.ok ? await metaRes.json().catch(() => ({})) : {};
        const itemsJson = itemsRes && itemsRes.ok ? await itemsRes.json().catch(() => ({})) : {};
        const plInfo = Array.isArray(metaJson.items) ? metaJson.items[0] : null;
        if (!plInfo && !Array.isArray(itemsJson.items)) {
          return replyBc({ ok: false, error: 'Playlist not accessible' }, sid, 404);
        }
        const rawItems = (itemsJson.items || []).filter((it) => it?.snippet?.resourceId?.videoId);
        const videoIds = rawItems.map((it) => it.snippet.resourceId.videoId).slice(0, 50);
        const durations = {};
        if (videoIds.length) {
          const dRes = await fetch(`https://www.googleapis.com/youtube/v3/videos?part=contentDetails&id=${encodeURIComponent(videoIds.join(','))}`, { headers: hdrs }).catch(() => null);
          const dj = dRes && dRes.ok ? await dRes.json().catch(() => ({})) : {};
          for (const v of dj.items || []) {
            durations[v.id] = parseIsoDurationSec(v.contentDetails?.duration);
          }
        }
        const tracks = rawItems.map((it) => {
          const sn = it.snippet || {};
          const vid = sn.resourceId.videoId;
          return {
            videoId: vid,
            title: sn.title || 'Track',
            artist: cleanChannelArtist(sn.videoOwnerChannelTitle || sn.channelTitle),
            channelId: sn.videoOwnerChannelId || null,
            durationSec: durations[vid] || null,
            thumbnailUrl: pickThumbUrl(sn.thumbnails),
          };
        });
        const plSn = plInfo?.snippet || {};
        return replyBc({
          ok: true,
          id: rawId.startsWith('VL') ? rawId : `VL${plId}`,
          title: plSn.title || 'Playlist',
          subtitle: plSn.channelTitle ? `Playlist • ${plSn.channelTitle}` : 'Playlist',
          meta: `${tracks.length} ${tracks.length === 1 ? 'song' : 'songs'}`,
          thumbnail: pickThumbUrl(plSn.thumbnails) || tracks[0]?.thumbnailUrl || null,
          description: plSn.description || null,
          tracks,
        }, sid);
      }

      if (url.pathname === '/api/bc/auth/yt/rate' && request.method === 'POST') {
        const { sid } = getBcSid(request, false);
        const sess = await getBcSession(stub, sid);
        const tok = await ensureValidOAuthToken(stub, sid, sess);
        if (!tok?.access_token) return replyBc({ ok: false, error: 'Not signed in' }, sid, 401);
        const body = await request.json().catch(() => ({}));
        const videoId = String(body.videoId || '').trim();
        const rating = ['like', 'dislike', 'none'].includes(body.rating) ? body.rating : 'none';
        if (!videoId) return replyBc({ ok: false, error: 'Missing videoId' }, sid, 400);
        const r = await fetch(`https://www.googleapis.com/youtube/v3/videos/rate?id=${encodeURIComponent(videoId)}&rating=${rating}`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${tok.access_token}` },
        }).catch(() => null);
        return replyBc({ ok: Boolean(r && r.ok) }, sid);
      }

      return replyBc({ ok: false, error: 'Unknown bc endpoint' }, '', 404);
    }

    // Serve byte-range responses for audio/video assets so iOS Safari / AVPlayer can play and seek cleanly
    if (request.method === 'GET' || request.method === 'HEAD') {
      const pathLower = url.pathname.toLowerCase();
      const mediaMime = pathLower.endsWith('.m4a')
        ? 'audio/mp4'
        : pathLower.endsWith('.mp4')
          ? 'video/mp4'
          : pathLower.endsWith('.mp3')
            ? 'audio/mpeg'
            : pathLower.endsWith('.ts')
              ? 'video/mp2t'
              : pathLower.endsWith('.webm')
                ? 'video/webm'
                : pathLower.endsWith('.m3u8')
                  ? 'application/vnd.apple.mpegurl'
                  : '';

      if (mediaMime) {
        const rangeHeader = request.headers.get('Range');
        if (rangeHeader && /^bytes=/i.test(rangeHeader) && request.method === 'GET') {
          const fullRes = await env.ASSETS.fetch(new Request(request.url, { method: 'GET' }));
          if (fullRes.ok) {
            const buf = await fullRes.arrayBuffer();
            const total = buf.byteLength;
            const match = /^bytes=(\d*)-(\d*)/i.exec(rangeHeader.trim());
            let start = 0;
            let end = total - 1;
            let valid = Boolean(match) && total > 0;
            if (valid && match) {
              const rawStart = match[1];
              const rawEnd = match[2];
              if (rawStart === '' && rawEnd === '') {
                valid = false;
              } else if (rawStart === '') {
                const suffixLen = Number(rawEnd);
                if (!Number.isFinite(suffixLen) || suffixLen <= 0) valid = false;
                start = Math.max(0, total - suffixLen);
                end = total - 1;
              } else {
                start = Number(rawStart);
                end = rawEnd === '' ? total - 1 : Math.min(total - 1, Number(rawEnd));
                if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= total || start > end) {
                  valid = false;
                }
              }
            }

            if (!valid) {
              const headers416 = new Headers(fullRes.headers);
              headers416.set('Content-Range', `bytes */${total}`);
              headers416.set('Accept-Ranges', 'bytes');
              return new Response(null, { status: 416, headers: headers416 });
            }

            const chunk = buf.slice(start, end + 1);
            const headers206 = new Headers(fullRes.headers);
            headers206.delete('content-encoding');
            headers206.set('Content-Type', headers206.get('Content-Type') || mediaMime);
            headers206.set('Accept-Ranges', 'bytes');
            headers206.set('Content-Range', `bytes ${start}-${end}/${total}`);
            headers206.set('Content-Length', String(chunk.byteLength));
            return new Response(chunk, { status: 206, headers: headers206 });
          }
          return fullRes;
        }

        const assetRes = await env.ASSETS.fetch(request);
        if (assetRes.ok) {
          const headers = new Headers(assetRes.headers);
          headers.set('Accept-Ranges', 'bytes');
          if (!headers.get('Content-Type')) headers.set('Content-Type', mediaMime);
          return new Response(assetRes.body, {
            status: assetRes.status,
            statusText: assetRes.statusText,
            headers,
          });
        }
        return assetRes;
      }
    }

    return env.ASSETS.fetch(request);
  },
};
