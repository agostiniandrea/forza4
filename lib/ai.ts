import {
  Board,
  Player,
  ROWS,
  COLS,
  WIN_LENGTH,
  applyMove,
  getWinCells,
  isDraw,
  getAvailableColumns,
} from "./game-engine";

export type AiDifficulty = "easy" | "medium" | "hard";

// "hard" ran at depth 7 before. Even with center-out ordering (below),
// worst-case positions still occasionally pushed past 6 seconds of
// synchronous main-thread search (measured over 60 randomized mid-game
// boards) — not just an E2E timing nuisance, a real freeze for whoever's
// playing. Depth 6 keeps the search meaningfully strong while bringing
// that same worst case down to ~1.2s (median ~0.56s), comfortable both
// for the UI and for the AI-mode E2E tests' timeouts.
const DEPTH: Record<AiDifficulty, number> = {
  easy: 2,
  medium: 4,
  hard: 6,
};

const AI_PLAYER: Player = 2;
const HUMAN_PLAYER: Player = 1;

// Columns ordered center-out. Minimax explores the most promising moves
// first, so alpha-beta pruning cuts far more branches — searching center
// columns before edges turns out to matter a lot for how many nodes get
// visited at a given depth (verified: ~4-5x fewer nodes at depth 7 versus
// left-to-right order on the same position).
const CENTER_ORDER: number[] = Array.from({ length: COLS }, (_, i) => i).sort(
  (a, b) => Math.abs(a - Math.floor(COLS / 2)) - Math.abs(b - Math.floor(COLS / 2))
);

function getOrderedColumns(board: Board): number[] {
  const available = new Set(getAvailableColumns(board));
  return CENTER_ORDER.filter((col) => available.has(col));
}

function scoreWindow(window: (Player | null)[], player: Player): number {
  const opponent = player === 1 ? 2 : 1;
  const count = window.filter((c) => c === player).length;
  const empty = window.filter((c) => c === null).length;
  const oppCount = window.filter((c) => c === opponent).length;

  if (count === 4) return 100;
  if (count === 3 && empty === 1) return 5;
  if (count === 2 && empty === 2) return 2;
  // Block opponent threats with high priority — must be close to win value
  if (oppCount === 3 && empty === 1) return -80;
  if (oppCount === 2 && empty === 2) return -2;
  return 0;
}

function evaluateBoard(board: Board, player: Player): number {
  let score = 0;

  // Prefer center column
  const centerCol = Math.floor(COLS / 2);
  const centerArray = board.map((row) => row[centerCol]);
  score += centerArray.filter((c) => c === player).length * 3;

  // Horizontal
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c <= COLS - WIN_LENGTH; c++) {
      const window = board[r].slice(c, c + WIN_LENGTH);
      score += scoreWindow(window, player);
    }
  }

  // Vertical
  for (let c = 0; c < COLS; c++) {
    for (let r = 0; r <= ROWS - WIN_LENGTH; r++) {
      const window = Array.from({ length: WIN_LENGTH }, (_, i) => board[r + i][c]);
      score += scoreWindow(window, player);
    }
  }

  // Diagonal ↘
  for (let r = 0; r <= ROWS - WIN_LENGTH; r++) {
    for (let c = 0; c <= COLS - WIN_LENGTH; c++) {
      const window = Array.from({ length: WIN_LENGTH }, (_, i) => board[r + i][c + i]);
      score += scoreWindow(window, player);
    }
  }

  // Diagonal ↗
  for (let r = WIN_LENGTH - 1; r < ROWS; r++) {
    for (let c = 0; c <= COLS - WIN_LENGTH; c++) {
      const window = Array.from({ length: WIN_LENGTH }, (_, i) => board[r - i][c + i]);
      score += scoreWindow(window, player);
    }
  }

  return score;
}

// Minimax only ever reaches a terminal state via the move that was just
// applied, so checking that one cell (O(1), bounded by WIN_LENGTH in each
// direction) tells us everything isTerminal()'s old full-board rescan did —
// scanning all 42 cells with a win-check on each, on *every* node of the
// search tree — without redoing work the caller already has for free.
function minimax(
  board: Board,
  depth: number,
  alpha: number,
  beta: number,
  isMaximizing: boolean,
  lastRow: number,
  lastCol: number
): number {
  const winCells = getWinCells(board, lastRow, lastCol);
  if (winCells) {
    return board[lastRow][lastCol] === AI_PLAYER ? 100000 + depth : -100000 - depth;
  }
  if (depth === 0 || isDraw(board)) {
    if (depth === 0) return evaluateBoard(board, AI_PLAYER) - evaluateBoard(board, HUMAN_PLAYER);
    return 0;
  }

  const cols = getOrderedColumns(board);

  if (isMaximizing) {
    let maxScore = -Infinity;
    for (const col of cols) {
      const result = applyMove(board, col, AI_PLAYER);
      if (!result) continue;
      const score = minimax(result.board, depth - 1, alpha, beta, false, result.row, col);
      maxScore = Math.max(maxScore, score);
      alpha = Math.max(alpha, score);
      if (beta <= alpha) break;
    }
    return maxScore;
  } else {
    let minScore = Infinity;
    for (const col of cols) {
      const result = applyMove(board, col, HUMAN_PLAYER);
      if (!result) continue;
      const score = minimax(result.board, depth - 1, alpha, beta, true, result.row, col);
      minScore = Math.min(minScore, score);
      beta = Math.min(beta, score);
      if (beta <= alpha) break;
    }
    return minScore;
  }
}

export function getBestMove(board: Board, difficulty: AiDifficulty): number {
  const cols = getAvailableColumns(board);
  if (cols.length === 0) return 0;

  // Easy: sometimes pick randomly
  if (difficulty === "easy" && Math.random() < 0.4) {
    return cols[Math.floor(Math.random() * cols.length)];
  }

  // Always take an immediate win
  for (const col of cols) {
    const result = applyMove(board, col, AI_PLAYER);
    if (result && getWinCells(result.board, result.row, col)) return col;
  }

  // Always block an immediate human win
  for (const col of cols) {
    const result = applyMove(board, col, HUMAN_PLAYER);
    if (result && getWinCells(result.board, result.row, col)) return col;
  }

  const depth = DEPTH[difficulty];
  let bestCol = cols[Math.floor(cols.length / 2)];
  let bestScore = -Infinity;

  for (const col of getOrderedColumns(board)) {
    const result = applyMove(board, col, AI_PLAYER);
    if (!result) continue;
    const score = minimax(result.board, depth - 1, -Infinity, Infinity, false, result.row, col);
    if (score > bestScore) {
      bestScore = score;
      bestCol = col;
    }
  }

  return bestCol;
}
