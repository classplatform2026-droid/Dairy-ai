import crypto from 'crypto';
import { Request } from 'express';

const SAFE_HOST_REGEX = /^[a-zA-Z0-9.-]+(?::\d{1,5})?$/;

export function getRequestBaseUrl(req: Request): string {
  const forwardedHost = typeof req.headers['x-forwarded-host'] === 'string'
    ? req.headers['x-forwarded-host'].split(',')[0].trim()
    : '';
  const hostHeader = forwardedHost || req.get('host') || '';
  const forwardedProto = typeof req.headers['x-forwarded-proto'] === 'string'
    ? req.headers['x-forwarded-proto'].split(',')[0].trim().toLowerCase()
    : '';

  if (hostHeader && SAFE_HOST_REGEX.test(hostHeader)) {
    const isLocalHost = hostHeader.startsWith('localhost') || hostHeader.startsWith('127.0.0.1');
    const proto =
      forwardedProto === 'https' || forwardedProto === 'http'
        ? forwardedProto
        : isLocalHost
        ? req.protocol || 'http'
        : 'https';
    return `${proto}://${hostHeader}`;
  }

  const appUrl = process.env.APP_URL;
  if (appUrl) {
    try {
      return new URL(appUrl).origin;
    } catch {
      // fall through
    }
  }

  return 'http://localhost:3000';
}

function sortObjectKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortObjectKeys);
  }
  if (value && typeof value === 'object') {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const val = (value as Record<string, unknown>)[key];
      if (val !== undefined) {
        sorted[key] = sortObjectKeys(val);
      }
    }
    return sorted;
  }
  return value;
}

export function computeArgsHash(args: Record<string, unknown>): string {
  const cleaned: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(args || {})) {
    if (key !== 'confirmToken' && val !== undefined) {
      cleaned[key] = val;
    }
  }
  const canonical = JSON.stringify(sortObjectKeys(cleaned));
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

export function sanitizeSummary(value: unknown, maxLen = 280): string {
  try {
    const raw = typeof value === 'string' ? value : JSON.stringify(value);
    // Redact anything resembling tokens or API keys
    const redacted = raw
      .replace(/(lnm_|lnr_|lnc_|lncode_|AIzaSy)[A-Za-z0-9_-]{8,}/g, '[REDACTED]')
      .replace(/"(password|token|accessToken|refreshToken|confirmToken|apiKey|secret)"\s*:\s*"[^"]*"/gi, '"$1":"[REDACTED]"');
    return redacted.length > maxLen ? `${redacted.slice(0, maxLen)}…` : redacted;
  } catch {
    return '[unavailable]';
  }
}
