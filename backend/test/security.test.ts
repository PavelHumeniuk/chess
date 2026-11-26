import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';

import { BusyError, createConcurrencyLimiter, createRateLimiter, parseTrustProxy, sanitizeFen } from '../security';

const jwt = require('jsonwebtoken') as {
  sign(payload: object, secret: string, options?: Record<string, unknown>): string;
};

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

describe('sanitizeFen', () => {
  it('accepts and normalizes legal positions', () => {
    expect(sanitizeFen(`  ${START_FEN}  `)).toBe(START_FEN);
  });

  it('rejects UCI command injection via newlines', () => {
    expect(sanitizeFen(`${START_FEN}\nsetoption name Debug Log File value /tmp/pwned`)).toBeNull();
    expect(sanitizeFen(`${START_FEN}\r\ngo infinite`)).toBeNull();
  });

  it('rejects malformed or illegal positions', () => {
    expect(sanitizeFen('')).toBeNull();
    expect(sanitizeFen(42)).toBeNull();
    expect(sanitizeFen('8/8/8/8/8/8/8/8 w - - 0 1')).toBeNull();
    // Black to move while the white king is already in check.
    expect(sanitizeFen('4k3/8/8/8/8/8/4r3/4K3 b - - 0 1')).toBeNull();
    expect(sanitizeFen(`${START_FEN} ${'x'.repeat(200)}`)).toBeNull();
  });
});

describe('createRateLimiter', () => {
  function createRes() {
    return {
      statusCode: 200,
      status(code: number) { this.statusCode = code; return this; },
      json() { return this; },
      cookie() { return this; },
      clearCookie() { return this; },
    };
  }

  it('limits per IP and keeps separate limiters independent', () => {
    const strict = createRateLimiter(2, 60_000);
    const loose = createRateLimiter(10, 60_000);
    let passed = 0;
    const next = () => { passed += 1; };

    for (let index = 0; index < 3; index += 1) loose({ ip: '1.1.1.1' }, createRes(), next);
    expect(passed).toBe(3);

    passed = 0;
    strict({ ip: '1.1.1.1' }, createRes(), next);
    strict({ ip: '1.1.1.1' }, createRes(), next);
    const blocked = createRes();
    strict({ ip: '1.1.1.1' }, blocked, next);
    strict({ ip: '2.2.2.2' }, createRes(), next);

    expect(passed).toBe(3);
    expect(blocked.statusCode).toBe(429);
  });
});

describe('createConcurrencyLimiter', () => {
  it('never runs more than the cap and rejects when the queue is full', async () => {
    const run = createConcurrencyLimiter(2, 1);
    let active = 0;
    let peak = 0;
    const releases: Array<() => void> = [];
    const task = () => new Promise<void>((resolve) => {
      active += 1;
      peak = Math.max(peak, active);
      releases.push(() => { active -= 1; resolve(); });
    });

    const first = run(task);
    const second = run(task);
    const queued = run(task);
    await expect(run(task)).rejects.toBeInstanceOf(BusyError);

    releases.shift()!();
    await first;
    // A fresh caller arriving right after a release must still wait.
    const late = run(task);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(peak).toBe(2);

    while (releases.length) {
      releases.shift()!();
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    await Promise.all([second, queued, late]);
    expect(peak).toBe(2);
  });
});

describe('parseTrustProxy', () => {
  it('defaults to one hop in production only', () => {
    expect(parseTrustProxy(undefined, true)).toBe(1);
    expect(parseTrustProxy(undefined, false)).toBe(false);
    expect(parseTrustProxy('2', false)).toBe(2);
    expect(parseTrustProxy('loopback', true)).toBe('loopback');
  });
});

describe('api hardening', () => {
  let app: unknown;

  beforeAll(async () => {
    process.env.JWT_SECRET = 'test-secret';
    app = (await import('../index')).default;
  });

  it('rejects engine requests with an injected FEN before spawning Stockfish', async () => {
    const response = await request(app as never)
      .post('/api/eval')
      .send({ fen: `${START_FEN}\nsetoption name Debug Log File value /tmp/x` });

    expect(response.status).toBe(400);
  });

  it('rejects progress updates for unknown puzzle ids', async () => {
    const token = jwt.sign({ id: 999_999, email: 'a@b.c', name: null, avatar: null }, 'test-secret');
    const response = await request(app as never)
      .post('/api/progress/not-a-real-puzzle')
      .set('Authorization', `Bearer ${token}`)
      .send({ success: true });

    expect(response.status).toBe(404);
  });

  it('rejects tokens signed with a different algorithm', async () => {
    const forged = jwt.sign({ id: 1, email: 'a@b.c', name: null, avatar: null }, 'test-secret', { algorithm: 'HS512' });
    const response = await request(app as never)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${forged}`);

    expect(response.status).toBe(401);
  });

  it('answers disallowed CORS origins with 403 instead of 500', async () => {
    const response = await request(app as never)
      .get('/api/auth/me')
      .set('Origin', 'https://evil.example');

    expect(response.status).toBe(403);
  });

  it('does not advertise Express', async () => {
    const response = await request(app as never).get('/api/auth/me');
    expect(response.headers['x-powered-by']).toBeUndefined();
    expect(response.headers['x-content-type-options']).toBe('nosniff');
  });
});

describe('engine output parsing', () => {
  it('scores checkmated and stalemated positions instead of returning no lines', async () => {
    const { parseAnalyze } = await import('../index');

    expect(parseAnalyze('info depth 0 score mate 0\nbestmove (none)\n', 10, 2))
      .toEqual([{ score: -10000, mate: 0, pv: [] }]);
    expect(parseAnalyze('info depth 0 score cp 0\nbestmove (none)\n', 10, 2))
      .toEqual([{ score: 0, mate: null, pv: [] }]);
  });

  it('keeps only lines at the target depth for normal positions', async () => {
    const { parseAnalyze } = await import('../index');
    const output = [
      'info depth 1 seldepth 1 multipv 1 score cp 20 nodes 1 pv e2e4',
      'info depth 2 seldepth 2 multipv 1 score cp 35 nodes 9 pv d2d4 d7d5',
      'info depth 2 seldepth 2 multipv 2 score mate -3 nodes 9 pv a2a3',
      'bestmove d2d4',
    ].join('\n');

    expect(parseAnalyze(output, 2, 2)).toEqual([
      { score: 35, mate: null, pv: ['d2d4', 'd7d5'] },
      { score: -10000, mate: -3, pv: ['a2a3'] },
    ]);
  });
});

describe('api routing and data shape', () => {
  it('exposes a health check and JSON 404s', async () => {
    const app = (await import('../index')).default;
    expect((await request(app as never).get('/api/health')).body).toEqual({ ok: true });

    const missing = await request(app as never).get('/api/does-not-exist');
    expect(missing.status).toBe(404);
    expect(missing.body).toEqual({ error: 'Not found' });
  });

  it('reports malformed JSON as a 400 without echoing the body', async () => {
    const app = (await import('../index')).default;
    const response = await request(app as never)
      .post('/api/eval')
      .set('Content-Type', 'application/json')
      .send('{bad');

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: 'Invalid JSON body' });
  });

  it('returns played_at as ISO-8601 UTC and syncs the Google profile', async () => {
    const { db, findOrCreateUser, getGames, insertGame } = await import('../db');
    const googleId = `iso-${Date.now()}`;
    const user = findOrCreateUser(googleId, 'old@example.com', 'Old', null);

    try {
      insertGame.run({
        userId: user.id, botRating: 800, playerColor: 'w', result: 'win',
        movesJson: '[]', moveTimesJson: '[]', moveNotesJson: '[]', totalMoves: 0,
      });
      const [game] = getGames.all(user.id);
      expect(game!.played_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);

      const updated = findOrCreateUser(googleId, 'new@example.com', 'New', 'https://example.com/a.png');
      expect(updated).toMatchObject({ id: user.id, email: 'new@example.com', name: 'New', avatar: 'https://example.com/a.png' });
    } finally {
      db.prepare('DELETE FROM games WHERE user_id = ?').run(user.id);
      db.prepare('DELETE FROM users WHERE id = ?').run(user.id);
    }
  });
});
