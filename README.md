[![Bounty](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver)
[![Rank](https://make.fun/badge/nonogram-solver-01-run-20261202/fahrezigalib-hue/nonogram-solver/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver)
[![Reward](https://make.fun/badge/nonogram-solver-01-run-20261202/fahrezigalib-hue/nonogram-solver/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver)

# Nonogram Solver

A nonogram solver in a single dependency-free `main.ts`. For each puzzle it runs exact line deduction (dynamic programming over every row and column) to a fixpoint, then full probing — every unknown cell tried both ways, with contradictions and cross-trial agreement fixing cells — and finally a work-budgeted depth-first search over whatever probing leaves open.

Fully deterministic: all budgets count line deductions and search nodes, never the clock, so repeated runs produce byte-identical solutions. On the kit's practice set it solves 6 of 10 puzzles (score 600,000 against the house line-guess baseline's 200,000) in about 29 seconds.
