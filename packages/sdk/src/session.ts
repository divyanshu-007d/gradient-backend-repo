import {
  type ClusterArchetype,
  type DeviceClass,
  type ReferralClass,
  type SessionContext,
  coldStartArchetype,
} from '@gradient/schema';
import { viewportClass } from './config.js';

const STORE_KEY = 'gradient.session';
const RETURNING_KEY = 'gradient.seen';

function uuid(): string {
  const c: Crypto | undefined = typeof crypto !== 'undefined' ? crypto : undefined;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();

  // RFC4122 v4 fallback for older browsers.
  const bytes = new Uint8Array(16);
  if (c && typeof c.getRandomValues === 'function') c.getRandomValues(bytes);
  else for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function deviceClass(): DeviceClass {
  return viewportClass();
}

/**
 * Referral CLASS, never the referrer URL. Coarse by design — this is a
 * clustering proxy, not an attribution system, and a full referrer is a much
 * larger privacy surface for no additional signal.
 */
export function referralClass(): ReferralClass {
  const params = new URLSearchParams(window.location.search);
  const medium = (params.get('utm_medium') ?? '').toLowerCase();
  const source = (params.get('utm_source') ?? '').toLowerCase();

  if (medium === 'email' || source === 'email' || source === 'newsletter') return 'email';
  if (medium === 'cpc' || medium === 'ppc' || medium === 'paid') return 'paid';
  if (medium === 'social' || /facebook|instagram|tiktok|twitter|x\.com|pinterest|reddit/.test(source)) {
    return 'social';
  }

  const ref = document.referrer;
  if (!ref) return 'direct';
  try {
    const host = new URL(ref).hostname.replace(/^www\./, '');
    if (host === window.location.hostname.replace(/^www\./, '')) return 'direct';
    if (/facebook|instagram|tiktok|twitter|x\.com|pinterest|reddit|linkedin/.test(host)) return 'social';
    if (/google|bing|duckduckgo|yahoo|ecosia|brave/.test(host)) return 'search';
    return 'other';
  } catch {
    return 'other';
  }
}

function readStored(): { session_id: string; started_at: string } | null {
  try {
    const raw = window.sessionStorage.getItem(STORE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { session_id?: unknown; started_at?: unknown };
    if (typeof parsed.session_id === 'string' && typeof parsed.started_at === 'string') {
      return { session_id: parsed.session_id, started_at: parsed.started_at };
    }
    return null;
  } catch {
    return null;
  }
}

function isReturning(): boolean {
  try {
    const seen = window.localStorage.getItem(RETURNING_KEY) === '1';
    window.localStorage.setItem(RETURNING_KEY, '1');
    return seen;
  } catch {
    return false;
  }
}

export interface Session {
  context: SessionContext;
  /** Cold-start assignment from cheap proxies, refined later by the server. */
  archetype: ClusterArchetype;
  isNew: boolean;
}

export function startSession(landingSurface: string): Session {
  const stored = readStored();
  const device = deviceClass();
  const referral = referralClass();

  const session_id = stored?.session_id ?? uuid();
  const started_at = stored?.started_at ?? new Date().toISOString();

  if (!stored) {
    try {
      window.sessionStorage.setItem(STORE_KEY, JSON.stringify({ session_id, started_at }));
    } catch {
      /* private mode — session stays in-memory for this pageview */
    }
  }

  const context: SessionContext = {
    session_id,
    device,
    referral,
    landing_surface: landingSurface,
    returning: isReturning(),
    started_at,
  };

  return {
    context,
    archetype: coldStartArchetype({ device, referral, landing_surface: landingSurface }),
    isNew: !stored,
  };
}

export { uuid };
