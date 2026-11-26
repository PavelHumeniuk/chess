import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import GameHistory from '../pages/GameHistory';
import EvalBar from '../components/EvalBar';
import type { GameRecord } from '../engine/eval';

const evalMocks = vi.hoisted(() => ({
  getGames: vi.fn(),
  getGame: vi.fn(),
  getAnalysis: vi.fn(() => Promise.resolve(null)),
  getAnalysisOrThrow: vi.fn(() => Promise.reject(new Error('no engine'))),
  deleteGame: vi.fn(),
  updateGameMoveNotes: vi.fn((_id: number, notes: string[]) => Promise.resolve(notes)),
}));

vi.mock('../components/Board', () => ({ default: () => <div data-testid="history-board" /> }));
vi.mock('../engine/eval', () => evalMocks);

function summary(id: number, result: GameRecord['result']): GameRecord {
  return { id, played_at: `2026-11-${10 + id}T12:00:00Z`, bot_rating: 1000 + id, player_color: 'w', result, total_moves: 5 };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GameHistory stats', () => {
  it('counts the current streak only from the newest consecutive results', async () => {
    // Newest first, as returned by the API: W, W, L, W.
    evalMocks.getGames.mockResolvedValue([summary(4, 'win'), summary(3, 'win'), summary(2, 'loss'), summary(1, 'win')]);

    render(<GameHistory />);
    expect(await screen.findByText(/current streak/i)).toHaveTextContent('Current streak: 2 wins');
    expect(screen.getByText(/best win streak/i)).toHaveTextContent('Best win streak: 2');
  });
});

describe('GameHistory notes', () => {
  it('saves a note typed just before leaving the replay', async () => {
    const game = { ...summary(9, 'win'), moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'], move_times: [1, 1, 1, 1, 1], move_notes: ['', '', '', '', ''] };
    evalMocks.getGames.mockResolvedValue([game]);
    evalMocks.getGame.mockResolvedValue(game);

    render(<GameHistory />);
    fireEvent.click(await screen.findByText(/bot 1009 elo/i));

    const noteField = await screen.findByPlaceholderText('Your note for 3.Bb5');
    fireEvent.change(noteField, { target: { value: 'Ruy Lopez' } });
    fireEvent.click(screen.getByText('← Games'));

    await waitFor(() => {
      expect(evalMocks.updateGameMoveNotes).toHaveBeenCalledWith(9, ['', '', '', '', 'Ruy Lopez']);
    });
  });
});

describe('EvalBar', () => {
  it('shows a finished mate for the side that delivered it', () => {
    // White has mated: from White's perspective the score is +10000 with mate 0.
    const { container } = render(<EvalBar show score={{ score: 10000, mate: 0 }} />);

    expect(screen.getByText('#')).toBeInTheDocument();
    expect(container.querySelector('.eval-bar__white')).toHaveStyle({ height: '100%' });
  });
});
