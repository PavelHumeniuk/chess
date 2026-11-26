import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import App from '../App';
import * as evalEngine from '../engine/eval';
import { ChessGame } from '../engine/ChessGame';

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 1, name: 'Test User', email: 'test@example.com' },
    loading: false,
    logout: vi.fn(),
  }),
  AuthProvider: ({ children }: { children: React.ReactNode }) => children,
}));

vi.mock('../engine/eval', () => ({
  getStockfishEvaluation: vi.fn(() => Promise.resolve({ score: 0, mate: null })),
  getPolgarPuzzle: vi.fn(),
  getEndgamePosition: vi.fn(),
  getStockfishBestMove: vi.fn(() => Promise.resolve(null)),
  reportPuzzleResult: vi.fn(() => Promise.resolve()),
  getPuzzleStats: vi.fn(() => Promise.resolve(null)),
  saveGame: vi.fn(() => Promise.resolve()),
}));

function mateInOne(id: string, fen: string, solution: string) {
  return {
    id,
    fen,
    moves: [],
    solution: [solution],
    rating: 1500,
    themes: ['Mate in One', 'polgar'],
    categoryRemaining: 1,
    categoryTotal: 1,
  };
}

async function startPolgar(puzzle: ReturnType<typeof mateInOne>) {
  (evalEngine.getPolgarPuzzle as Mock).mockResolvedValueOnce(puzzle);
  render(<App />);
  fireEvent.click(screen.getByText('Polgar'));
  fireEvent.click(screen.getByText('Start Game'));
  await waitFor(() => expect(screen.getByTestId('square-a1')).toBeInTheDocument());
  await waitFor(() => expect(evalEngine.getPolgarPuzzle).toHaveBeenCalled());
}

function dragPiece(from: string, to: string) {
  const dataTransfer = { getData: () => from, setData: vi.fn(), dropEffect: '', effectAllowed: '' };
  fireEvent.drop(screen.getByTestId(`square-${to}`), { dataTransfer });
}

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
});

describe('Polgar puzzle regressions', () => {
  it('checks dragged moves against the solution instead of bypassing the puzzle', async () => {
    await startPolgar(mateInOne('polgar-drag', '6k1/5ppp/8/8/8/8/8/RR4K1 w - - 0 1', 'a1a8'));

    dragPiece('a1', 'a2');

    await waitFor(() => expect(evalEngine.reportPuzzleResult).toHaveBeenCalledWith('polgar-drag', false));
  });

  it('accepts an alternative mating move for mate-in-one', async () => {
    await startPolgar(mateInOne('polgar-alt', '6k1/5ppp/8/8/8/8/8/RR4K1 w - - 0 1', 'a1a8'));

    fireEvent.click(screen.getByTestId('square-b1'));
    fireEvent.click(screen.getByTestId('square-b8'));

    await waitFor(() => expect(evalEngine.reportPuzzleResult).toHaveBeenCalledWith('polgar-alt', true));
  });

  it('routes promotion choices through the puzzle checker and shows the mover\'s pieces', async () => {
    await startPolgar(mateInOne('polgar-promo', '7k/5P2/6K1/8/8/8/8/8 w - - 0 1', 'f7f8q'));

    fireEvent.click(screen.getByTestId('square-f7'));
    fireEvent.click(screen.getByTestId('square-f8'));

    const queenButton = await screen.findByTestId('promote-q');
    expect(queenButton).toHaveTextContent('♕');
    fireEvent.click(queenButton);

    await waitFor(() => expect(evalEngine.reportPuzzleResult).toHaveBeenCalledWith('polgar-promo', true));
  });
});

describe('ChessGame helpers', () => {
  it('detects a mating move without changing the position', () => {
    const game = new ChessGame('6k1/5ppp/8/8/8/8/8/RR4K1 w - - 0 1');
    const before = game.fen();

    expect(game.wouldCheckmate('b1', 'b8')).toBe(true);
    expect(game.wouldCheckmate('b1', 'b2')).toBe(false);
    expect(game.wouldCheckmate('b1', 'c3')).toBe(false);
    expect(game.fen()).toBe(before);
  });

  it('round-trips move history through PGN for resumed games', () => {
    const game = new ChessGame();
    game.makeMove('e2', 'e4');
    game.makeMove('e7', 'e5');
    game.makeMove('g1', 'f3');

    const restored = new ChessGame();
    restored.loadPgn(game.pgn());

    expect(restored.history()).toEqual(['e4', 'e5', 'Nf3']);
    expect(restored.fen()).toBe(game.fen());
  });
});
