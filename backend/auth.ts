import { OAuth2Client, type TokenPayload } from 'google-auth-library';

import { findOrCreateUser } from './db';
import type { AuthUser, RequestLike, ResponseLike } from './types';

const jwt = require('jsonwebtoken') as {
  sign(payload: AuthUser, secret: string, options: { expiresIn: string; algorithm: 'HS256' }): string;
  verify(token: string, secret: string, options: { algorithms: ['HS256'] }): AuthUser;
};

const client = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);
const COOKIE_NAME = 'chess_token';

function cookieOptions(): Record<string, unknown> {
  // The SPA and API share one origin in production (Traefik routes /api), so
  // SameSite=Lax works and keeps the cookie off cross-site POST/DELETE requests.
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
  };
}

/** Reads the JWT from `Authorization: Bearer` or the auth cookie and verifies it. */
export function verifyRequestToken(req: RequestLike): AuthUser | null {
  const authHeader = req.headers?.authorization;
  const bearer = typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
    ? authHeader.slice('Bearer '.length).trim()
    : null;
  const token = bearer || readCookieToken(req);
  const secret = process.env.JWT_SECRET;
  if (!token || !secret) return null;

  try {
    const user = jwt.verify(token, secret, { algorithms: ['HS256'] });
    return typeof user?.id === 'number' ? user : null;
  } catch {
    return null;
  }
}

export function readCookieToken(req: RequestLike): string | null {
  const cookieHeader = req.headers?.cookie;
  const rawCookieHeader = Array.isArray(cookieHeader) ? cookieHeader.join(';') : cookieHeader || '';
  const cookies = rawCookieHeader.split(';');
  for (const item of cookies) {
    const [rawName, ...valueParts] = item.trim().split('=');
    if (rawName === COOKIE_NAME) {
      try {
        return decodeURIComponent(valueParts.join('='));
      } catch {
        return null;
      }
    }
  }
  return null;
}

function setAuthCookie(res: ResponseLike, token: string): void {
  res.cookie(COOKIE_NAME, token, {
    ...cookieOptions(),
    maxAge: 30 * 24 * 60 * 60 * 1000,
  });
}

/**
 * POST /auth/google
 * Accepts the Google ID token credential from the frontend,
 * verifies it, creates/fetches the user, and returns a JWT.
 */
export async function googleLogin(req: RequestLike<{ credential?: string }>, res: ResponseLike): Promise<ResponseLike> {
  try {
    const credential = typeof req.body?.credential === 'string' ? req.body.credential : '';
    if (!credential) {
      return res.status(400).json({ error: 'Google credential is required' });
    }
    if (!process.env.GOOGLE_CLIENT_ID || !process.env.JWT_SECRET) {
      console.error('Google auth misconfiguration: missing GOOGLE_CLIENT_ID or JWT_SECRET');
      return res.status(500).json({ error: 'Authentication service misconfigured' });
    }

    const ticket = await client.verifyIdToken({
      idToken: credential,
      audience: process.env.GOOGLE_CLIENT_ID,
    });

    const payload = ticket.getPayload() as TokenPayload | undefined;
    if (!payload?.sub || !payload.email || payload.email_verified === false) {
      return res.status(401).json({ error: 'Invalid Google token' });
    }

    const user = findOrCreateUser(
      payload.sub,
      payload.email,
      payload.name ?? null,
      payload.picture ?? null,
    );

    const token = jwt.sign(
      { id: user.id, email: user.email, name: user.name, avatar: user.avatar },
      process.env.JWT_SECRET,
      { expiresIn: '30d', algorithm: 'HS256' },
    );

    setAuthCookie(res, token);
    return res.json({ user: { id: user.id, email: user.email, name: user.name, avatar: user.avatar } });
  } catch (err) {
    console.error('Google auth error:', err);
    return res.status(401).json({ error: 'Invalid Google token' });
  }
}

/**
 * GET /auth/me
 * Returns the current user from their JWT (auth cookie or Authorization: Bearer).
 */
export function getMe(req: RequestLike, res: ResponseLike): ResponseLike {
  const user = verifyRequestToken(req);
  if (!user) {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
  return res.json({ user: { id: user.id, email: user.email, name: user.name, avatar: user.avatar } });
}

export function logout(_req: RequestLike, res: ResponseLike): ResponseLike {
  res.clearCookie(COOKIE_NAME, cookieOptions());
  return res.json({ ok: true });
}
