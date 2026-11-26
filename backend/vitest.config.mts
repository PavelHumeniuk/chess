import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { defineConfig } from 'vitest/config';

// Keep tests away from the developer's real backend/data/chess.db.
const testDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chess-backend-test-'));

export default defineConfig({
  test: {
    // All test files share one temp SQLite file.
    fileParallelism: false,
    env: {
      CHESS_DATA_DIR: testDataDir,
      NODE_ENV: 'test',
    },
  },
});
