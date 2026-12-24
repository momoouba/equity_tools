'use strict';

const path = require('path');

const BRANDING_NAME = /^[A-Za-z0-9._-]{1,180}$/;

function uploadRequestName(req) {
  const raw = String(req.originalUrl || req.url || '').split('?')[0];
  const prefix = '/api/uploads/';
  if (!raw.startsWith(prefix)) return '';
  const rest = raw.slice(prefix.length);
  if (!rest || rest.includes('/') || rest.includes('\\') || rest.includes('..')) return '';
  let name = rest;
  try {
    name = decodeURIComponent(rest);
  } catch (_) {
    return '';
  }
  if (!BRANDING_NAME.test(name) || name !== path.basename(name)) return '';
  return name;
}

async function brandingFilenames() {
  const db = require('../db');
  const rows = await db.query(
    "SELECT config_value FROM system_config WHERE config_key IN ('logo', 'login_background')"
  );
  const names = new Set();
  for (const row of rows) {
    const name = path.basename(String(row.config_value || '').trim());
    if (name && BRANDING_NAME.test(name)) names.add(name);
  }
  return names;
}

async function isPublicBrandingUpload(req) {
  const method = String(req.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') return false;
  const name = uploadRequestName(req);
  if (!name) return false;
  const names = await brandingFilenames();
  return names.has(name);
}

function isSafeUploadBasename(name) {
  return BRANDING_NAME.test(String(name || '')) && String(name) === path.basename(String(name));
}

module.exports = {
  uploadRequestName,
  brandingFilenames,
  isPublicBrandingUpload,
  isSafeUploadBasename,
};
