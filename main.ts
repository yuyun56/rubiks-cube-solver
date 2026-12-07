// A two-phase Rubik's Cube solver, the entry for rubiks-cube-solver-01.
// It answers every instance of a set: reads /input/<id>/cube.txt (a 54-letter
// facelet string, Kociemba order U R F D L B) and writes /output/<id>/solution.txt with a move string
// in the half-turn metric.
//
// Method: Kociemba's two-phase algorithm, implemented here from the algorithm's published coordinate
// definitions, with one deliberate difference from the house baseline (cubejs's first solution of at
// most 22 moves): this solver keeps searching. It enumerates phase-1 solutions depth by depth and,
// for each state of the subgroup G1 it reaches, asks what phase 2 still costs: a table bound first
// (cheap, and enough to discard most candidates against the best total already in hand), then an
// exact phase-2 search inside the length that would still improve the total. The best total over
// every candidate examined is the answer, and the examination runs under a fixed node budget. All
// budgets count search nodes, never the clock, and the program reads no clock, no randomness and
// no environment beyond the input/output directories, so two executions on the same set write the
// same bytes.
//
// Phase 1 coordinates: corner twist (2187), edge flip (2048), slice combination (495).
// Phase 2 coordinates: corner permutation (40320), UD-edge permutation (40320), slice permutation (24).
// Pruning tables are exact breadth-first distances of coordinate pairs, generated at start-up from
// the move tables (nothing is shipped but this file, so the tables cost start-up time, not bytes).

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';

// The six clockwise face turns as cubie permutations and orientation changes, exactly as the
// competition's published cube definition gives them (corners URF UFL ULB UBR DFR DLF DBL DRB,
// edges UR UF UL UB DR DF DL DB FR FL BL BR).
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// A cubie cube: cp/co for the 8 corners, ep/eo for the 12 edges.
function identityCube() {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

// this = this followed by m, in the published convention: new.cp[to] = cp[m.cp[to]] and the
// orientation of the moved cubie gains m's orientation at its destination.
function multiplyInPlace(c, m) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let to = 0; to < 8; to++) {
    const from = m.cp[to];
    cp[to] = c.cp[from];
    co[to] = (c.co[from] + m.co[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    const from = m.ep[to];
    ep[to] = c.ep[from];
    eo[to] = (c.eo[from] + m.eo[to]) % 2;
  }
  c.cp = cp; c.co = co; c.ep = ep; c.eo = eo;
  return c;
}

function cloneCube(c) {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}

// The 18 moves: move number = face * 3 + power (0 quarter, 1 half, 2 counter-quarter).
const MOVES = [];
for (let face = 0; face < 6; face++) {
  for (let power = 0; power < 3; power++) {
    const c = identityCube();
    for (let k = 0; k <= power; k++) multiplyInPlace(c, BASIC[face]);
    MOVES.push(c);
  }
}
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ---- facelet string -> cubie cube (the published net) ----
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = identityCube();
  const seenC = new Set(), seenE = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const want = s[CORNER_FACELET[i][ori]] + s[CORNER_FACELET[i][(ori + 1) % 3]] + s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.indexOf(want);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j; c.co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.indexOf(a + b), o = 0;
    if (j < 0) { j = EDGE_COLOR.indexOf(b + a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j; c.eo[i] = o;
  }
  return c;
}

// ---- coordinates ----
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function binom(n, k) {
  if (k < 0 || k > n || n < 0) return 0;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}

function getTwist(c) { let v = 0; for (let i = 0; i < 7; i++) v = v * 3 + c.co[i]; return v; }
function setTwist(c, v) {
  let sum = 0;
  for (let i = 6; i >= 0; i--) { c.co[i] = v % 3; sum += c.co[i]; v = (v / 3) | 0; }
  c.co[7] = (3 - (sum % 3)) % 3;
}
function getFlip(c) { let v = 0; for (let i = 0; i < 11; i++) v = v * 2 + c.eo[i]; return v; }
function setFlip(c, v) {
  let sum = 0;
  for (let i = 10; i >= 0; i--) { c.eo[i] = v % 2; sum += c.eo[i]; v = (v / 2) | 0; }
  c.eo[11] = (2 - (sum % 2)) % 2;
}
// Slice: the combination of the four positions held by the slice edges (8..11), colex rank.
function getSlice(c) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (c.ep[i] >= 8) pos.push(i);
  let v = 0;
  for (let i = 0; i < 4; i++) v += binom(pos[i], i + 1);
  return v;
}
function setSlice(c, v) {
  const pos = [0, 0, 0, 0];
  for (let i = 3; i >= 0; i--) {
    let x = i;
    while (binom(x + 1, i + 1) <= v) x++;
    pos[i] = x;
    v -= binom(x, i + 1);
  }
  const inSlice = new Set(pos);
  let nextSlice = 8, nextOther = 0;
  for (let i = 0; i < 12; i++) c.ep[i] = inSlice.has(i) ? nextSlice++ : nextOther++;
}
function getPermRank(a) {
  const n = a.length;
  let rank = 0;
  for (let i = 0; i < n; i++) {
    let cnt = 0;
    for (let j = i + 1; j < n; j++) if (a[j] < a[i]) cnt++;
    rank += cnt * FACT[n - 1 - i];
  }
  return rank;
}
function setPermRank(a, rank) {
  const n = a.length;
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const idx = (rank / f) | 0;
    rank -= idx * f;
    a[i] = avail.splice(idx, 1)[0];
  }
}
function getCornPerm(c) { return getPermRank(c.cp); }
function setCornPerm(c, v) { setPermRank(c.cp, v); }
function getUDEdgePerm(c) { return getPermRank(c.ep.slice(0, 8)); }
function setUDEdgePerm(c, v) { const a = [0, 1, 2, 3, 4, 5, 6, 7]; setPermRank(a, v); for (let i = 0; i < 8; i++) c.ep[i] = a[i]; }
function getSlicePerm(c) { return getPermRank(c.ep.slice(8, 12).map((x) => x - 8)); }
function setSlicePerm(c, v) { const a = [0, 1, 2, 3]; setPermRank(a, v); for (let i = 0; i < 4; i++) c.ep[8 + i] = a[i] + 8; }

const SLICE_GOAL = getSlice(identityCube()); // 494 in this numbering

// ---- move tables: table[coord * moves + m] = the coordinate after move m ----
function buildMoveTable(size, get, set, moves) {
  const table = new Int32Array(size * moves.length);
  const rep = identityCube();
  for (let v = 0; v < size; v++) {
    const base = identityCube();
    set(base, v);
    for (let i = 0; i < moves.length; i++) {
      const c = cloneCube(base);
      multiplyInPlace(c, MOVES[moves[i]]);
      table[v * moves.length + i] = get(c);
    }
  }
  return table;
}

const ALL18 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
// Phase 2 moves: U, U2, U', D, D2, D', R2, L2, F2, B2 (move numbers in the 18-move numbering).
const P2 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

let twistMove, flipMove, sliceMove, cornMove, udEdgeMove, slicePermMove;
let pruneTS, pruneFS, pruneTF, pruneCS, pruneES;

// Exact BFS distances over a pair of coordinates: dist[a * bSize + b].
function buildPrune(aSize, bSize, aTable, bTable, moves, aGoal, bGoal) {
  const dist = new Int8Array(aSize * bSize).fill(-1);
  const queue = new Int32Array(aSize * bSize);
  let head = 0, tail = 0;
  const start = aGoal * bSize + bGoal;
  dist[start] = 0;
  queue[tail++] = start;
  const nm = moves.length;
  while (head < tail) {
    const cur = queue[head++];
    const a = (cur / bSize) | 0, b = cur % bSize;
    const d = dist[cur] + 1;
    for (let i = 0; i < nm; i++) {
      const na = aTable[a * nm + i], nb = bTable[b * nm + i];
      const nidx = na * bSize + nb;
      if (dist[nidx] === -1) {
        dist[nidx] = d;
        queue[tail++] = nidx;
      }
    }
  }
  return dist;
}

function initTables() {
  twistMove = buildMoveTable(2187, getTwist, setTwist, ALL18);
  flipMove = buildMoveTable(2048, getFlip, setFlip, ALL18);
  sliceMove = buildMoveTable(495, getSlice, setSlice, ALL18);
  cornMove = buildMoveTable(40320, getCornPerm, setCornPerm, P2);
  udEdgeMove = buildMoveTable(40320, getUDEdgePerm, setUDEdgePerm, P2);
  slicePermMove = buildMoveTable(24, getSlicePerm, setSlicePerm, P2);
  pruneTS = buildPrune(2187, 495, twistMove, sliceMove, ALL18, 0, SLICE_GOAL);
  pruneFS = buildPrune(2048, 495, flipMove, sliceMove, ALL18, 0, SLICE_GOAL);
  pruneTF = buildPrune(2187, 2048, twistMove, flipMove, ALL18, 0, 0);
  pruneCS = buildPrune(40320, 24, cornMove, slicePermMove, P2, 0, 0);
  pruneES = buildPrune(40320, 24, udEdgeMove, slicePermMove, P2, 0, 0);
}

// ---- search ----
// One shared node counter with a hard cap: the only budget the search knows, so runs are repeatable.
const ABORT = Symbol('abort');
let nodesUsed = 0;
let nodeLimit = 0;
function tick() {
  if ((++nodesUsed & 1023) === 0 && nodesUsed > nodeLimit) throw ABORT;
}

const OPP = [3, 4, 5, 0, 1, 2]; // opposite face of U R F D L B
const path1 = new Int8Array(64); // phase-1 moves of the path being explored
const path2 = new Int8Array(64); // phase-2 moves of the current phase-2 search
let bestMoves = null; // best complete solution found so far (array of move numbers)
let bestLen = Infinity;

function h1(twist, flip, slice) {
  let a = pruneTS[twist * 495 + slice];
  const b = pruneFS[flip * 495 + slice];
  if (b > a) a = b;
  const c = pruneTF[twist * 2048 + flip];
  return c > a ? c : a;
}
function h2(corn, udEdge, slicePerm) {
  const a = pruneCS[corn * 24 + slicePerm];
  const b = pruneES[udEdge * 24 + slicePerm];
  return a > b ? a : b;
}

// Phase-2 IDA*: search for a phase-2 solution of at most `limit` moves from these coordinates.
// Returns the length of the solution found (path2[0..len) holds it), or -1 when there is none
// within the limit.
function search2(corn, udEdge, slicePerm, g, limit, lastFace) {
  tick();
  if (corn === 0 && udEdge === 0 && slicePerm === 0) return g;
  if (g + h2(corn, udEdge, slicePerm) > limit) return -1;
  for (let i = 0; i < P2.length; i++) {
    const m = P2[i];
    const face = (m / 3) | 0;
    if (face === lastFace) continue;
    if (lastFace >= 0 && face === OPP[lastFace] && face < lastFace) continue;
    path2[g] = m;
    const r = search2(
      cornMove[corn * 10 + i], udEdgeMove[udEdge * 10 + i], slicePermMove[slicePerm * 10 + i],
      g + 1, limit, face,
    );
    if (r >= 0) return r;
  }
  return -1;
}

// The G1 states one depth of phase-1 enumeration reaches, with their phase-2 coordinates and
// table bound, collected so they can be judged most-promising first.
let goalList = [];

function collectPhase1(cube, twist, flip, slice, g, d1, lastFace) {
  tick();
  if (g + h1(twist, flip, slice) > d1) return;
  if (g === d1) {
    if (goalList.length < 2000000) {
      const mid = cloneCube(cube);
      for (let i = 0; i < g; i++) multiplyInPlace(mid, MOVES[path1[i]]);
      const corn = getCornPerm(mid), udEdge = getUDEdgePerm(mid), slicePerm = getSlicePerm(mid);
      goalList.push({
        g, moves: Array.from(path1.slice(0, g)), corn, udEdge, slicePerm,
        lb2: h2(corn, udEdge, slicePerm),
      });
    }
    return;
  }
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === lastFace) continue;
    if (lastFace >= 0 && face === OPP[lastFace] && face < lastFace) continue;
    path1[g] = m;
    collectPhase1(
      cube,
      twistMove[twist * 18 + m], flipMove[flip * 18 + m], sliceMove[slice * 18 + m],
      g + 1, d1, face,
    );
  }
}

// Judge one collected G1 state: skipped when its phase-2 bound cannot improve the best total in
// hand; otherwise an exact phase-2 search, deepened from the bound, inside the length that would
// improve (or, with no total in hand yet, the bound plus a few moves).
function judgeGoal(goal) {
  const { g, corn, udEdge, slicePerm, lb2 } = goal;
  if (g + lb2 >= bestLen) return;
  const ceiling = bestLen === Infinity ? lb2 + 6 : bestLen - g - 1;
  for (let lim = lb2; lim <= ceiling; lim++) {
    const len2 = search2(corn, udEdge, slicePerm, 0, lim, -1);
    if (len2 >= 0) {
      bestMoves = goal.moves.concat(Array.from(path2.slice(0, len2)));
      bestLen = g + len2;
      return;
    }
  }
}

function solveCube(cube) {
  const twist = getTwist(cube), flip = getFlip(cube), slice = getSlice(cube);
  if (twist === 0 && flip === 0 && slice === SLICE_GOAL
    && getCornPerm(cube) === 0 && getUDEdgePerm(cube) === 0 && getSlicePerm(cube) === 0) return [];
  bestMoves = null;
  bestLen = Infinity;
  nodesUsed = 0;
  nodeLimit = 40000000; // per cube, counted in search nodes across the whole examination
  const d1lb = h1(twist, flip, slice);
  try {
    // Phase 1 never needs more than 12 moves on any cube; our scrambles sit well under that.
    // Climb depth by depth: each depth's G1 states are judged most-promising first, and deeper
    // phase-1 paths often buy their extra moves back in phase 2, so keep climbing while the
    // total is still beatable and the budget is healthy.
    for (let d1 = d1lb; d1 <= 12; d1++) {
      goalList = [];
      try {
        collectPhase1(cube, twist, flip, slice, 0, d1, -1);
      } catch (e) {
        if (e !== ABORT) throw e;
      }
      goalList.sort((a, b) => a.lb2 - b.lb2);
      for (const goal of goalList) judgeGoal(goal);
      if (bestLen <= 17) break;
      if (nodesUsed > nodeLimit) break;
    }
  } catch (e) {
    if (e !== ABORT) throw e;
  }
  if (bestMoves === null) throw new Error('no solution found within the node budget');
  return bestMoves;
}

// ---- the program ----
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
initTables();
for (const id of readdirSync(I).sort()) {
  const cube = fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  const moves = solveCube(cube);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
