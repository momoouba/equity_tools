'use strict';

const { fetchMpRssBinary, getMpRssConfig } = require('./mpRssClient');
const { qrPngDataUrl } = require('./qrPng');

function sniffImageType(buf) {
  if (!buf || buf.length < 12) return '';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) return 'image/gif';
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return '';
}

function toImageDataUrl(buf) {
  const type = sniffImageType(buf);
  if (!type) return '';
  return `data:${type};base64,${Buffer.from(buf).toString('base64')}`;
}

function decodeDataImage(src) {
  const raw = String(src || '').trim();
  const matched = raw.match(/^data:(image\/(?:png|jpeg|jpg|gif|webp));base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!matched) return '';
  try {
    return toImageDataUrl(Buffer.from(matched[2].replace(/\s+/g, ''), 'base64'));
  } catch (_) {
    return '';
  }
}

function decodeRawBase64Image(src) {
  const raw = String(src || '').trim();
  if (!raw || raw.length < 32 || /[^A-Za-z0-9+/=\s]/.test(raw)) return '';
  try {
    return toImageDataUrl(Buffer.from(raw.replace(/\s+/g, ''), 'base64'));
  } catch (_) {
    return '';
  }
}

function internalQrPath(scanUrl) {
  const raw = String(scanUrl || '').trim();
  if (!raw || /^data:image\//i.test(raw)) return '';
  let path = raw;
  if (/^https?:\/\//i.test(raw)) {
    try {
      const parsed = new URL(raw);
      const host = String(parsed.hostname || '').toLowerCase();
      let configuredHost = '';
      try {
        configuredHost = new URL(getMpRssConfig().baseUrl).hostname.toLowerCase();
      } catch (_) {
        configuredHost = '';
      }
      const allowedHost = host === 'we-mp-rss'
        || host === '127.0.0.1'
        || host === 'localhost'
        || (configuredHost && host === configuredHost);
      if (!allowedHost) return '';
      path = parsed.pathname + parsed.search;
    } catch (_) {
      return '';
    }
  }
  if (path.startsWith('/we-mp-rss/')) path = path.slice('/we-mp-rss'.length);
  if (!path.startsWith('/') || path.includes('..') || path.includes('\\')) return '';
  if (
    !/^\/(static|qr)\//i.test(path)
    && !/^\/api\/v1\/wx\/weread\//i.test(path)
    && !/\.(png|jpe?g|gif|webp)(\?|$)/i.test(path)
  ) {
    return '';
  }
  return path;
}

function encodeableLoginUrl(scanUrl) {
  const raw = String(scanUrl || '').trim();
  if (!raw || raw.length > 512) return '';
  if (/^weixin:\/\//i.test(raw)) return raw;
  if (!/^https?:\/\//i.test(raw)) return '';
  try {
    const parsed = new URL(raw);
    if (parsed.username || parsed.password) return '';
    return raw;
  } catch (_) {
    return '';
  }
}

async function toBrowserQr(qr) {
  const src = String((qr && qr.scanUrl) || '').trim();
  if (!src) {
    const err = new Error('未返回二维码');
    err.statusCode = 502;
    throw err;
  }

  const fromData = decodeDataImage(src) || decodeRawBase64Image(src);
  if (fromData) {
    return { ...qr, scanUrl: fromData, isImage: true };
  }

  const path = internalQrPath(src);
  if (path) {
    const fetched = await fetchMpRssBinary(path);
    const dataUrl = toImageDataUrl(fetched.buffer);
    if (!dataUrl) {
      const err = new Error('二维码图片无效');
      err.statusCode = 502;
      throw err;
    }
    return { ...qr, scanUrl: dataUrl, isImage: true };
  }

  if (/\.(png|jpe?g|gif|webp)(\?|$)/i.test(src) || /^https?:\/\//i.test(src) && /\/(static|qr)\//i.test(src)) {
    const err = new Error('二维码地址无效');
    err.statusCode = 502;
    throw err;
  }

  const loginUrl = encodeableLoginUrl(src);
  if (loginUrl) {
    return {
      ...qr,
      scanUrl: await qrPngDataUrl(loginUrl),
      isImage: true,
    };
  }

  const err = new Error('二维码地址无效');
  err.statusCode = 502;
  throw err;
}

module.exports = {
  toBrowserQr,
  internalQrPath,
  encodeableLoginUrl,
  decodeDataImage,
};
