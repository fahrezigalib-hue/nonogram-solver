// Nonogram solver — entry for make.fun's "Build the best nonogram solver".
// Reads every instance under the input dir (<id>/puzzle.txt) and writes
// <id>/solution.txt. Method, per puzzle:
//   1. exact line deduction (dynamic programming over each row and column)
//      propagated to a fixpoint with a worklist;
//   2. full probing: every unknown cell is tried both ways, contradictions
//      fix the opposite value, and cells both trials agree on are fixed too;
//   3. depth-first search over the cells probing leaves open.
// Deterministic: every phase is budgeted by counted line deductions and
// search nodes, never by the clock, and the program reads no clock at all.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = -1;

function parseClue(text) {
  const t = (text ?? "").trim();
  if (t === "" || t === "0") return [];
  return t.split(/\s+/).map(Number);
}

function parsePuzzle(text) {
  const lines = text.split("\n");
  const [width, height] = lines[0].split(" ").map(Number);
  const rows = [];
  for (let r = 0; r < height; r++) rows.push(parseClue(lines[1 + r]));
  const cols = [];
  for (let c = 0; c < width; c++) cols.push(parseClue(lines[1 + height + c]));
  return { width, height, rows, cols };
}

// Deduce one line. cells: Int8Array of length n (UNKNOWN/FILLED/EMPTY).
// Returns false on contradiction; otherwise writes forced cells into cells
// and pushes the index of every cell it set into changedIdx.
function deduceLine(cells, blocks, changedIdx) {
  const n = cells.length;
  const k = blocks.length;
  // Prefix sums of "cannot be filled" so any range can be tested in O(1).
  const badFill = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) badFill[i + 1] = badFill[i] + (cells[i] === EMPTY ? 1 : 0);
  const rangeFillable = (a, b) => badFill[b] - badFill[a] === 0;
  const canEmpty = (i) => cells[i] !== FILLED;

  // P[i][j]: prefix [0,i) realises the first j blocks and ends at a boundary
  // (i == 0, or cell i-1 is empty). Q[i][j]: block j-1 ends exactly at i.
  const W = k + 1;
  const P = new Uint8Array((n + 1) * W);
  const Q = new Uint8Array((n + 1) * W);
  P[0 * W + 0] = 1;
  for (let i = 1; i <= n; i++) {
    for (let j = 0; j <= k; j++) {
      const anyEnd = P[(i - 1) * W + j] || Q[(i - 1) * W + j];
      if (anyEnd && canEmpty(i - 1)) P[i * W + j] = 1;
      if (j >= 1 && i >= blocks[j - 1]) {
        const st = i - blocks[j - 1];
        if (P[st * W + (j - 1)] && rangeFillable(st, i)) Q[i * W + j] = 1;
      }
    }
  }
  // S[i][j]: suffix [i,n) realises blocks j..k-1 and starts at a boundary
  // (i == n, or cell i is empty). R[i][j]: block j starts exactly at i.
  // One descending pass: R[i] needs S[i+len] (larger index, already done) and
  // S[i] needs S[i+1] and R[i+1] (both done in the previous iteration).
  const S = new Uint8Array((n + 1) * W);
  const R = new Uint8Array((n + 1) * W);
  S[n * W + k] = 1;
  for (let i = n - 1; i >= 0; i--) {
    for (let j = 0; j < k; j++) {
      const len = blocks[j];
      if (i + len <= n && rangeFillable(i, i + len) && S[(i + len) * W + (j + 1)]) {
        R[i * W + j] = 1;
      }
    }
    for (let j = 0; j <= k; j++) {
      const anyStart = S[(i + 1) * W + j] || R[(i + 1) * W + j];
      if (anyStart && canEmpty(i)) S[i * W + j] = 1;
    }
  }
  // Whole line realisable?
  if (!(P[n * W + k] || Q[n * W + k])) return false;

  // Valid starts per block, computed once: block j may start at st when the
  // prefix before it and the suffix after it both reach a boundary. A diff
  // array turns those starts into per-cell fill coverage in O(n + starts).
  const cover = new Int32Array(n + 1);
  for (let j = 0; j < k; j++) {
    const len = blocks[j];
    for (let st = 0; st + len <= n; st++) {
      if (P[st * W + j] && S[(st + len) * W + (j + 1)]) {
        cover[st] += 1;
        cover[st + len] -= 1;
      }
    }
  }
  let running = 0;
  const fillCover = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    running += cover[i];
    fillCover[i] = running > 0 ? 1 : 0;
  }

  for (let i = 0; i < n; i++) {
    const fillPossible = fillCover[i] === 1;
    // Empty possible: split the line at i between j and k-j blocks.
    let emptyPossible = false;
    if (canEmpty(i)) {
      for (let j = 0; j <= k; j++) {
        const leftOk = P[i * W + j] || Q[i * W + j];
        const rightOk = S[(i + 1) * W + j] || R[(i + 1) * W + j];
        if (leftOk && rightOk) {
          emptyPossible = true;
          break;
        }
      }
    }
    if (!fillPossible && !emptyPossible) return false;
    if (cells[i] === UNKNOWN) {
      if (!fillPossible) {
        cells[i] = EMPTY;
        changedIdx.push(i);
      } else if (!emptyPossible) {
        cells[i] = FILLED;
        changedIdx.push(i);
      }
    }
  }
  return true;
}

// Propagate line deductions with a worklist: only lines touched by a change
// are rechecked. seedCells lists the cells a trial or branch just set (every
// other line is already at its fixpoint); null seeds every line. work.lines
// counts line deductions so callers can budget by work. False on
// contradiction.
function propagate(grid, puzzle, seedCells, work) {
  const { width, height, rows, cols } = puzzle;
  const rowTodo = new Set();
  const colTodo = new Set();
  if (seedCells === null) {
    for (let r = 0; r < height; r++) rowTodo.add(r);
    for (let c = 0; c < width; c++) colTodo.add(c);
  } else {
    for (const cell of seedCells) {
      rowTodo.add(Math.floor(cell / width));
      colTodo.add(cell % width);
    }
  }
  const rowLine = new Int8Array(width);
  const colLine = new Int8Array(height);
  const changedIdx = [];
  while (rowTodo.size > 0 || colTodo.size > 0) {
    if (rowTodo.size > 0) {
      const r = rowTodo.values().next().value;
      rowTodo.delete(r);
      for (let c = 0; c < width; c++) rowLine[c] = grid[r * width + c];
      changedIdx.length = 0;
      work.lines++;
      if (!deduceLine(rowLine, rows[r], changedIdx)) return false;
      for (const c of changedIdx) {
        grid[r * width + c] = rowLine[c];
        colTodo.add(c);
      }
    }
    if (colTodo.size > 0) {
      const c = colTodo.values().next().value;
      colTodo.delete(c);
      for (let r = 0; r < height; r++) colLine[r] = grid[r * width + c];
      changedIdx.length = 0;
      work.lines++;
      if (!deduceLine(colLine, cols[c], changedIdx)) return false;
      for (const r of changedIdx) {
        grid[r * width + c] = colLine[r];
        rowTodo.add(r);
      }
    }
  }
  return true;
}

function countUnknown(grid) {
  let n = 0;
  for (const v of grid) if (v === UNKNOWN) n++;
  return n;
}

// Full probing over the grid (changed in place). The grid must already be at
// a propagation fixpoint. Returns 'solved', 'stuck' or 'contradiction'.
function probe(grid, puzzle, work, budget) {
  for (let moved = true; moved; ) {
    moved = false;
    for (let cell = 0; cell < grid.length; cell++) {
      if (grid[cell] !== UNKNOWN) continue;
      if (work.lines > budget) return "stuck";
      const a = Int8Array.from(grid);
      a[cell] = FILLED;
      const aOk = propagate(a, puzzle, [cell], work);
      if (aOk && countUnknown(a) === 0) {
        grid.set(a);
        return "solved";
      }
      const b = Int8Array.from(grid);
      b[cell] = EMPTY;
      const bOk = propagate(b, puzzle, [cell], work);
      if (bOk && countUnknown(b) === 0) {
        grid.set(b);
        return "solved";
      }
      if (!aOk && !bOk) return "contradiction";
      if (!aOk) {
        grid.set(b);
        moved = true;
        continue;
      }
      if (!bOk) {
        grid.set(a);
        moved = true;
        continue;
      }
      // Agreement: any cell both trials settle the same way is forced.
      let changed = false;
      for (let i = 0; i < grid.length; i++) {
        if (grid[i] === UNKNOWN && a[i] !== UNKNOWN && a[i] === b[i]) {
          grid[i] = a[i];
          changed = true;
        }
      }
      if (changed) {
        if (!propagate(grid, puzzle, null, work)) return "contradiction";
        moved = true;
      }
    }
  }
  return countUnknown(grid) === 0 ? "solved" : "stuck";
}

// Budgets scale with puzzle area: the 60-70 tier rarely yields to probing or
// shallow search, so it gets a bounded slice and the set keeps its time for
// the tiers that do solve. All budgets count work, never time.
function budgetsFor(area) {
  if (area > 2500) {
    return { probe: 40000, dfsNodes: 4000, dfsWork: 200000 };
  }
  return { probe: 150000, dfsNodes: 30000, dfsWork: 1500000 };
}

function solve(puzzle) {
  const { width, height } = puzzle;
  const budgets = budgetsFor(width * height);
  const work = { lines: 0 };
  const grid = new Int8Array(width * height);

  let solvedGrid = null;
  if (propagate(grid, puzzle, null, work)) {
    if (countUnknown(grid) === 0) {
      solvedGrid = grid;
    } else {
      const status = probe(grid, puzzle, work, work.lines + budgets.probe);
      if (status === "solved") {
        solvedGrid = grid;
      } else if (status === "stuck") {
        // Depth-first search on what probing left open: branch on the first
        // unknown cell of the line with the fewest unknown cells.
        const dfsWork = { lines: 0 };
        const budget = { nodes: 0 };
        const branchCell = (g) => {
          let best = -1;
          let bestCount = Infinity;
          for (let r = 0; r < height; r++) {
            let n = 0;
            let first = -1;
            for (let c = 0; c < width; c++) {
              if (g[r * width + c] === UNKNOWN) {
                n++;
                if (first < 0) first = r * width + c;
              }
            }
            if (n > 0 && n < bestCount) {
              bestCount = n;
              best = first;
            }
          }
          for (let c = 0; c < width; c++) {
            let n = 0;
            let first = -1;
            for (let r = 0; r < height; r++) {
              if (g[r * width + c] === UNKNOWN) {
                n++;
                if (first < 0) first = r * width + c;
              }
            }
            if (n > 0 && n < bestCount) {
              bestCount = n;
              best = first;
            }
          }
          return best;
        };
        const dfs = (g, seedCells) => {
          if (budget.nodes >= budgets.dfsNodes || dfsWork.lines >= budgets.dfsWork) return null;
          if (!propagate(g, puzzle, seedCells, dfsWork)) return null;
          const cell = branchCell(g);
          if (cell < 0) return g;
          budget.nodes++;
          for (const value of [FILLED, EMPTY]) {
            const next = Int8Array.from(g);
            next[cell] = value;
            const found = dfs(next, [cell]);
            if (found) return found;
          }
          return null;
        };
        solvedGrid = dfs(Int8Array.from(grid), null);
      }
    }
  }

  const finalGrid = solvedGrid ?? grid;
  const lines = [];
  for (let r = 0; r < height; r++) {
    let line = "";
    for (let c = 0; c < width; c++) {
      line += finalGrid[r * width + c] === FILLED ? "#" : ".";
    }
    lines.push(line);
  }
  return lines.join("\n") + "\n";
}

const inputDir = process.env.MAKEFUN_INPUT_DIR ?? "/input";
const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
for (const id of readdirSync(inputDir).sort()) {
  const text = readFileSync(join(inputDir, id, "puzzle.txt"), "utf8");
  const puzzle = parsePuzzle(text);
  const answer = solve(puzzle);
  mkdirSync(join(outputDir, id), { recursive: true });
  writeFileSync(join(outputDir, id, "solution.txt"), answer, "utf8");
}
