# rubiks-cube-solver

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/yuyun56/rubiks-cube-solver/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/yuyun56/rubiks-cube-solver/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

**A two-phase Rubik's Cube solver that keeps searching.** One program,
`main.ts`, answers every instance of a set: it reads `/input/<id>/cube.txt`
(a 54-letter facelet string, Kociemba order U R F D L B) and writes
`/output/<id>/solution.txt` with a move string in the half-turn metric.

## How it solves

Kociemba's two-phase algorithm, in coordinates written out in the file:

- **Phase 1** drives the cube into the subgroup G1 (all edges oriented, all
  corners oriented, the four slice edges in the slice), working in the
  twist (2187), flip (2048) and slice (495) coordinates.
- **Phase 2** finishes inside G1 with the ten moves that keep it there,
  working in the corner-permutation (40320), UD-edge-permutation (40320)
  and slice-permutation (24) coordinates.
- **Pruning tables** are exact breadth-first distances of coordinate pairs
  — twist×slice, flip×slice, twist×flip for phase 1, corner×slicePerm and
  UDedge×slicePerm for phase 2 — generated at start-up from the move
  tables. Nothing is shipped but the one source file, so the tables cost
  start-up time, not repository bytes.

## Where it differs from a first-solution solver

The house baseline answers with the first solution its search finds. This
solver instead enumerates phase-1 solutions depth by depth, collects every
G1 state a depth reaches, and judges them most-promising first: a table
bound discards a candidate that cannot beat the best total already in
hand, and the rest get an exact phase-2 search inside the length that
would still improve. The answer is the best total over every candidate
examined, and the examination runs under a fixed budget counted in search
nodes — never the clock — so two executions on the same set write the
same bytes.

On the kit's practice set it averages about 19.9 moves against the house
baseline's 21.7 (practice score 663,744 against 585,405), and on thirty
fresh 16–18-move scrambles drawn for testing it solved all thirty with a
mean of 18.9 moves.

## Run it

```
mkdir -p out
MAKEFUN_INPUT_DIR=<input set> MAKEFUN_OUTPUT_DIR=out node main.ts
```

Node 22, no dependencies. The whole set is answered in one run, well
inside the 60-second wall.
