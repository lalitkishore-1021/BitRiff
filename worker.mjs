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
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Admin-Key',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function formatPhoneModel(rawModel, ua) {
  const m = (rawModel || '').trim();
  if (!m || m.toUpperCase() === 'K') return '';
  if (/^SM-/i.test(m)) return `Samsung Galaxy (${m})`;
  if (/^Pixel/i.test(m)) return `Google ${m}`;
  if (/^RMX/i.test(m)) return `Realme (${m})`;
  if (/^CPH/i.test(m)) return /OnePlus/i.test(ua || '') ? `OnePlus (${m})` : `OPPO / OnePlus (${m})`;
  if (/^(LE|NE|KB|GM|HD|IN|DN|MT|EB|IV|AC|PG|DE|PH)\d{4}/i.test(m)) return `OnePlus (${m})`;
  if (/^(M2|2[1-6]\d{2}|23\d{2}|24\d{2})/i.test(m)) return `Xiaomi / Redmi (${m})`;
  if (/^V2/i.test(m)) return `vivo (${m})`;
  if (/^I2/i.test(m)) return `iQOO (${m})`;
  if (/^(A0|A1)\d{2}/i.test(m)) return `Nothing Phone (${m})`;
  if (/^moto/i.test(m) || /^XT\d/i.test(m)) return `Motorola (${m})`;
  return m;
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
        CREATE INDEX IF NOT EXISTS idx_visits_last_seen ON visits(last_seen_at DESC);
      `);
      try {
        this.ctx.storage.sql.exec("ALTER TABLE visits ADD COLUMN listener_name TEXT NOT NULL DEFAULT ''");
      } catch {
        // Column already exists on fresh tables
      }
    });
  }

  async fetch(request) {
    const url = new URL(request.url);
    const sql = this.ctx.storage.sql;

    if (request.method === 'POST' && url.pathname === '/track') {
      const p = await request.json().catch(() => ({}));
      const now = new Date().toISOString();
      const sessionId = String(p.sessionId || '').slice(0, 80) || crypto.randomUUID();
      const visitorId = String(p.visitorId || '').slice(0, 80);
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
      const eventType = rawEvent === 'download' ? 'download' : rawEvent === 'name' ? 'name' : 'visit';
      const downloadFile = String(p.downloadFile || 'BitRiff-v1.16.apk').slice(0, 140);

      const existing = [...sql.exec('SELECT id FROM visits WHERE session_id = ? LIMIT 1', sessionId)];

      if (!existing.length) {
        sql.exec(
          `INSERT INTO visits (
            session_id, visitor_id, listener_name, ip, country, city, region, isp, timezone,
            device, os, browser, screen, referrer, page_path, host, user_agent,
            first_seen_at, last_seen_at, page_views, downloaded, downloaded_at, download_file, download_count
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          sessionId,
          visitorId,
          listenerName,
          ip,
          country,
          city,
          region,
          isp,
          timezone,
          device,
          os,
          browser,
          screen,
          referrer,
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
      } else if (eventType === 'download') {
        sql.exec(
          `UPDATE visits
           SET last_seen_at = ?,
               listener_name = CASE WHEN ? != '' THEN ? ELSE listener_name END,
               device = CASE WHEN ? != '' THEN ? ELSE device END,
               os = CASE WHEN ? != '' THEN ? ELSE os END,
               browser = CASE WHEN ? != '' THEN ? ELSE browser END,
               downloaded = 1,
               downloaded_at = CASE WHEN downloaded_at = '' THEN ? ELSE downloaded_at END,
               download_file = ?,
               download_count = download_count + 1
           WHERE session_id = ?`,
          now,
          listenerName,
          listenerName,
          device,
          device,
          os,
          os,
          browser,
          browser,
          now,
          downloadFile,
          sessionId
        );
      } else if (eventType === 'name') {
        sql.exec(
          `UPDATE visits
           SET last_seen_at = ?,
               listener_name = CASE WHEN ? != '' THEN ? ELSE listener_name END,
               device = CASE WHEN ? != '' THEN ? ELSE device END,
               os = CASE WHEN ? != '' THEN ? ELSE os END,
               browser = CASE WHEN ? != '' THEN ? ELSE browser END
           WHERE session_id = ?`,
          now,
          listenerName,
          listenerName,
          device,
          device,
          os,
          os,
          browser,
          browser,
          sessionId
        );
      } else {
        sql.exec(
          `UPDATE visits
           SET last_seen_at = ?,
               page_views = page_views + 1,
               listener_name = CASE WHEN ? != '' THEN ? ELSE listener_name END,
               device = CASE WHEN ? != '' THEN ? ELSE device END,
               os = CASE WHEN ? != '' THEN ? ELSE os END,
               browser = CASE WHEN ? != '' THEN ? ELSE browser END,
               screen = CASE WHEN ? != '' THEN ? ELSE screen END,
               page_path = ?
           WHERE session_id = ?`,
          now,
          listenerName,
          listenerName,
          device,
          device,
          os,
          os,
          browser,
          browser,
          screen,
          screen,
          pagePath,
          sessionId
        );
      }

      if (listenerName && visitorId) {
        sql.exec(
          `UPDATE visits SET listener_name = ? WHERE visitor_id = ? AND listener_name = ''`,
          listenerName,
          visitorId
        );
      }

      sql.exec('DELETE FROM visits WHERE id NOT IN (SELECT id FROM visits ORDER BY id DESC LIMIT 5000)');
      return Response.json({ ok: true, sessionId, event: eventType, timestamp: now });
    }

    if (request.method === 'GET' && url.pathname === '/stats') {
      const totals = [...sql.exec(`
        SELECT
          COUNT(*) AS totalVisits,
          COUNT(DISTINCT CASE WHEN visitor_id != '' THEN visitor_id ELSE ip || '|' || device END) AS uniqueVisitors,
          COALESCE(SUM(CASE WHEN downloaded = 1 THEN 1 ELSE 0 END), 0) AS totalDownloads,
          COALESCE(SUM(page_views), 0) AS totalPageViews
        FROM visits
      `)][0] || { totalVisits: 0, uniqueVisitors: 0, totalDownloads: 0, totalPageViews: 0 };

      const todayPrefix = new Date().toISOString().slice(0, 10) + '%';
      const todayRow = [...sql.exec(`
        SELECT
          COUNT(*) AS todayVisits,
          COALESCE(SUM(CASE WHEN downloaded = 1 THEN 1 ELSE 0 END), 0) AS todayDownloads
        FROM visits
        WHERE first_seen_at LIKE ?
      `, todayPrefix)][0] || { todayVisits: 0, todayDownloads: 0 };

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

        const chModel = formatPhoneModel(request.headers.get('Sec-CH-UA-Model')?.replace(/"/g, '').trim() || '', ua);
        const chPlatform = request.headers.get('Sec-CH-UA-Platform')?.replace(/"/g, '').trim() || '';
        const chVer = request.headers.get('Sec-CH-UA-Platform-Version')?.replace(/"/g, '').trim() || '';

        const clientModel = formatPhoneModel(String(payload.deviceModel || ''), ua) || String(payload.deviceModel || '').trim();
        const bestDevice = String(clientModel || chModel || parsedUa.device).trim();
        const clientOs = String(payload.osVersion || '').trim();
        const headerOs = chPlatform ? `${chPlatform}${chVer && chVer !== '0.0.0' ? ` ${chVer.split('.')[0]}` : ''}` : '';
        const bestOs = String(
          (clientOs && clientOs !== 'Android 0' ? clientOs : '') || headerOs || parsedUa.os
        ).trim();
        const bestBrowser = String(payload.browserName || parsedUa.browser).trim();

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

    return env.ASSETS.fetch(request);
  },
};
