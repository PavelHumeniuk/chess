import { readCookieToken, verifyRequestToken } from '../auth';
import type { NextFunction, RequestLike, ResponseLike } from '../types';

/**
 * Middleware that verifies the JWT from the auth cookie or `Authorization: Bearer`.
 * Attaches req.user = { id, email, name, avatar } on success.
 */
export default function requireAuth(req: RequestLike, res: ResponseLike, next: NextFunction): ResponseLike | void {
  const authHeader = req.headers?.authorization;
  const hasToken = (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) || readCookieToken(req) !== null;
  if (!hasToken) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  const user = verifyRequestToken(req);
  if (!user) {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }

  req.user = user;
  next();
}
