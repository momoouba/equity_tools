'use strict';

const { isAppEnabled, appKeyFromName } = require('../utils/appEnabled');
const { normalizeDataAppName, DATA_APP_NEWS_SENTIMENT } = require('../utils/enterpriseDataApp');
const { loadLinkByToken } = require('../utils/appPublish');

function pathOnlyOf(req) {
  return String(req.originalUrl || req.url || '').split('?')[0];
}

function starts(pathOnly, prefix) {
  return pathOnly === prefix || pathOnly.startsWith(`${prefix}/`);
}

function dataAppFromReq(req) {
  const fromQuery = req.query && req.query.data_app_name;
  const fromBody = req.body && typeof req.body === 'object' && !Array.isArray(req.body)
    ? req.body.data_app_name
    : undefined;
  const name = normalizeDataAppName(fromQuery || fromBody || DATA_APP_NEWS_SENTIMENT);
  return name || DATA_APP_NEWS_SENTIMENT;
}

async function resolveRequiredApps(req) {
  const pathOnly = pathOnlyOf(req);
  if (
    pathOnly === '/api/health'
    || pathOnly === '/api/healthz'
    || starts(pathOnly, '/api/auth')
    || pathOnly === '/api/system/basic-config'
    || starts(pathOnly, '/api/system/uploads')
  ) {
    return [];
  }

  if (starts(pathOnly, '/api/app-publish/verify')) {
    const token = String(req.query.token || '').trim();
    if (!token) return [];
    try {
      const link = await loadLinkByToken(token);
      const key = link ? appKeyFromName(link.app_name) : null;
      return key ? [key] : [];
    } catch (_) {
      return [];
    }
  }

  if (starts(pathOnly, '/api/app-publish')) {
    const appName = String(
      (req.query && req.query.appName)
      || (req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body.appName : '')
      || ''
    ).trim();
    const key = appKeyFromName(appName);
    return key ? [key] : [];
  }

  if (req.publishLink && req.publishLink.app_name) {
    const key = appKeyFromName(req.publishLink.app_name);
    if (key) return [key];
  }

  if (
    starts(pathOnly, '/api/news')
    || starts(pathOnly, '/api/news-share')
    || starts(pathOnly, '/api/news-analysis')
    || starts(pathOnly, '/api/news-detail')
    || starts(pathOnly, '/api/additional-accounts')
    || starts(pathOnly, '/api/h5/news')
    || starts(pathOnly, '/api/wewe-probe')
    || starts(pathOnly, '/api/wewe-live-qr')
  ) {
    return ['news'];
  }
  if (
    starts(pathOnly, '/api/listing')
    || starts(pathOnly, '/api/listing-share')
    || starts(pathOnly, '/api/h5/listing')
  ) {
    return ['listing'];
  }
  if (starts(pathOnly, '/api/performance') || starts(pathOnly, '/api/h5/performance')) {
    return ['performance'];
  }
  if (starts(pathOnly, '/api/project-sourcing') || starts(pathOnly, '/api/h5/financing-events')) {
    return ['projectSourcing'];
  }
  if (starts(pathOnly, '/api/competitor-analysis') || starts(pathOnly, '/api/h5/competitor')) {
    return ['competitor'];
  }
  if (starts(pathOnly, '/api/valuation') || starts(pathOnly, '/api/h5/valuation')) {
    return ['valuation'];
  }
  if (starts(pathOnly, '/api/enterprises')) {
    const key = appKeyFromName(dataAppFromReq(req));
    return key ? [key] : ['news'];
  }
  if (starts(pathOnly, '/api/integrations/agent/v1/competitor')) return ['competitor'];
  if (starts(pathOnly, '/api/integrations/agent/v1/valuation')) return ['valuation'];
  if (starts(pathOnly, '/api/integrations/agent/v1/subjects')) return ['competitor'];
  if (starts(pathOnly, '/api/qichacha') || pathOnly === '/api/companies/search') {
    return ['__any_business__'];
  }
  return [];
}

async function requireAppEnabled(req, res, next) {
  try {
    const method = String(req.method || 'GET').toUpperCase();
    if (method === 'OPTIONS') return next();
    const keys = await resolveRequiredApps(req);
    if (!keys.length) return next();
    if (keys[0] === '__any_business__') {
      const flags = await Promise.all(
        ['news', 'projectSourcing', 'competitor', 'valuation'].map((k) => isAppEnabled(k))
      );
      if (flags.some(Boolean)) return next();
      return res.status(403).json({ success: false, message: '相关应用已关闭' });
    }
    for (const key of keys) {
      if (!(await isAppEnabled(key))) {
        return res.status(403).json({ success: false, message: '该应用已关闭' });
      }
    }
    return next();
  } catch (err) {
    console.error('requireAppEnabled', err);
    return res.status(500).json({ success: false, message: '应用开关校验失败' });
  }
}

module.exports = { requireAppEnabled };
