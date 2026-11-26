import { Chess, validateFen } from 'chess.js';

import type { NextFunction, RequestLike, ResponseLike } from './types';

const MAX_FEN_LENGTH = 100;

/**
 * Validates a client-supplied FEN and returns chess.js's canonical form, or null.
 *
 * The FEN is interpolated into UCI commands sent to Stockfish over stdin, so it
 * must never contain newlines or anything other than a legal position: a raw
 * "\n" would let a caller inject arbitrary UCI commands (e.g. `setoption name
 * Debug Log File value <path>`), and illegal positions can crash the engine.
 */
export function sanitizeFen(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const fen = raw.trim();
  if (!fen || fen.length > MAX_FEN_LENGTH || /[^\x20-\x7e]/.test(fen)) return null;
  if (!validateFen(fen).ok) return null;

  try {
    const chess = new Chess(fen);
    // The side that just moved must not be left in check.
    const sideToMove = chess.turn();
    const opponent = sideToMove === 'w' ? 'b' : 'w';
    const opponentKing = chess.findPiece({ type: 'k', color: opponent })[0];
    if (!opponentKing || chess.isAttacked(opponentKing, sideToMove)) return null;
    return chess.fen();
  } catch {
    return null;
  }
}

/**
 * Fixed-window, per-IP rate limiter. Each limiter owns its own bucket map, and
 * expired buckets are swept so the map cannot grow without bound.
 */
export function createRateLimiter(limit: number, windowMs: number) {
  const hits = new Map<string, { count: number; windowStart: number }>();
  let lastSweep = Date.now();

  return (req: RequestLike, res: ResponseLike, next: NextFunction): ResponseLike | void => {
    const now = Date.now();
    if (now - lastSweep > windowMs) {
      for (const [key, bucket] of hits) {
        if (now - bucket.windowStart > windowMs) hits.delete(key);
      }
      lastSweep = now;
    }

    const key = req.ip || req.socket?.remoteAddress || 'unknown';
    const existing = hits.get(key);

    if (!existing || now - existing.windowStart > windowMs) {
      hits.set(key, { count: 1, windowStart: now });
      return next();
    }

    existing.count += 1;
    if (existing.count > limit) {
      return res.status(429).json({ error: 'Too many requests. Please try again later.' });
    }

    return next();
  };
}

export class BusyError extends Error {
  constructor() {
    super('Engine is busy. Please try again shortly.');
    this.name = 'BusyError';
  }
}

/**
 * Caps how many tasks (Stockfish processes) run at once. Extra callers wait in
 * a bounded queue; once the queue is full, callers get a BusyError.
 */
export function createConcurrencyLimiter(maxConcurrent: number, maxQueued: number) {
  let active = 0;
  const queue: Array<() => void> = [];

  // A finishing task hands its slot straight to the next waiter, so a new
  // caller can never slip in between and push `active` over the cap.
  const release = () => {
    const nextTask = queue.shift();
    if (nextTask) nextTask();
    else active -= 1;
  };

  return async function run<T>(task: () => Promise<T>): Promise<T> {
    if (active >= maxConcurrent) {
      if (queue.length >= maxQueued) throw new BusyError();
      await new Promise<void>((resolve) => queue.push(resolve));
    } else {
      active += 1;
    }
    try {
      return await task();
    } finally {
      release();
    }
  };
}

/** Parses the TRUST_PROXY env var into an Express `trust proxy` setting. */
export function parseTrustProxy(value: string | undefined, isProduction: boolean): boolean | number | string {
  if (value === undefined || value === '') return isProduction ? 1 : false;
  if (value === 'true') return true;
  if (value === 'false') return false;
  const hops = Number(value);
  return Number.isInteger(hops) && hops >= 0 ? hops : value;
}
