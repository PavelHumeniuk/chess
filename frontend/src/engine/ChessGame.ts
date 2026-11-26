import { Chess } from 'chess.js';
import type { Square, PieceColor, PieceType, GameStatus, MoveResult, Board } from './types';

export class ChessGame {
    private chess: Chess;

    constructor(fen?: string) {
        this.chess = new Chess(fen);
    }

    getBoard(): Board {
        return this.chess.board().map((row) =>
            row.map((sq) => (sq ? { type: sq.type as PieceType, color: sq.color as PieceColor } : null))
        );
    }

    /** True if the move is legal and checkmates, without changing the position. */
    wouldCheckmate(from: Square, to: Square, promotion?: PieceType): boolean {
        const probe = new Chess(this.chess.fen());
        try {
            probe.move({ from, to, promotion });
        } catch {
            return false;
        }
        return probe.isCheckmate();
    }

    getLegalMoves(square: Square): Square[] {
        const moves = this.chess.moves({ square, verbose: true });
        return moves.map((m) => m.to as Square);
    }

    makeMove(from: Square, to: Square, promotion?: PieceType): MoveResult {
        try {
            const move = this.chess.move({ from, to, promotion });
            if (!move) {
                return { success: false };
            }
            return {
                success: true,
                san: move.san,
                captured: move.captured
                    ? { type: move.captured as PieceType, color: (move.color === 'w' ? 'b' : 'w') as PieceColor }
                    : undefined,
                promotion: !!move.promotion,
            };
        } catch {
            return { success: false };
        }
    }

    getStatus(): GameStatus {
        if (this.chess.isCheckmate()) {
            // The player whose turn it is has been checkmated, so the winner is the other player
            const winner = this.chess.turn() === 'w' ? 'b' : 'w';
            return { state: 'checkmate', winner: winner as PieceColor };
        }
        if (this.chess.isStalemate()) {
            return { state: 'stalemate' };
        }
        if (this.chess.isDraw()) {
            let reason = 'draw';
            if (this.chess.isThreefoldRepetition()) reason = 'threefold repetition';
            else if (this.chess.isInsufficientMaterial()) reason = 'insufficient material';
            // 50-move rule is also covered by isDraw()
            return { state: 'draw', reason };
        }
        if (this.chess.inCheck()) {
            return { state: 'check', turn: this.chess.turn() as PieceColor };
        }
        return { state: 'playing', turn: this.chess.turn() as PieceColor };
    }

    isGameOver(): boolean {
        return this.chess.isGameOver();
    }

    turn(): PieceColor {
        return this.chess.turn() as PieceColor;
    }

    history(): string[] {
        return this.chess.history();
    }

    fen(): string {
        return this.chess.fen();
    }

    reset(): void {
        this.chess.reset();
    }

    load(fen: string): void {
        this.chess.load(fen);
    }

    /** PGN including move history (and a FEN header when the start position is custom). */
    pgn(): string {
        return this.chess.pgn();
    }

    loadPgn(pgn: string): void {
        this.chess.loadPgn(pgn);
    }

    needsPromotion(from: Square, to: Square): boolean {
        const moves = this.chess.moves({ square: from, verbose: true });
        return moves.some((m) => m.to === to && m.promotion);
    }

    getSanForUci(uciMove: string): string | null {
        if (uciMove.length < 4) return null;
        const from = uciMove.slice(0, 2) as Square;
        const to = uciMove.slice(2, 4) as Square;
        const promotion = (uciMove.length > 4 ? uciMove[4] : undefined) as PieceType | undefined;

        try {
            const temp = new Chess(this.chess.fen());
            const move = temp.move({ from, to, promotion });
            return move?.san ?? null;
        } catch {
            return null;
        }
    }

    getKingSquare(color: PieceColor): Square | null {
        const board = this.chess.board();
        for (let r = 0; r < 8; r++) {
            for (let c = 0; c < 8; c++) {
                const sq = board[r][c];
                if (sq && sq.type === 'k' && sq.color === color) {
                    const file = String.fromCharCode(97 + c);
                    const rank = 8 - r;
                    return `${file}${rank}` as Square;
                }
            }
        }
        return null;
    }

    /** Apply a SAN move (e.g. 'e4', 'Nf3', 'O-O'). Returns from/to if successful, null otherwise. */
    makeSanMove(san: string): { from: Square; to: Square } | null {
        const legalMoves = this.chess.moves({ verbose: true });
        const match = legalMoves.find((m) => m.san === san);
        if (!match) return null;
        const result = this.makeMove(match.from as Square, match.to as Square, match.promotion as PieceType | undefined);
        return result.success ? { from: match.from as Square, to: match.to as Square } : null;
    }
}
