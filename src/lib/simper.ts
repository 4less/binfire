/**
 * SIMPER (similarity percentages, Clarke 1993): which taxa account for the
 * Bray-Curtis dissimilarity between two groups of samples?
 *
 * For every between-group sample pair (i in A, j in B) the Bray-Curtis
 * dissimilarity splits exactly into per-taxon terms
 *     |x_ik − x_jk| / Σ_k (x_ik + x_jk)
 * Averaging each term over all pairs gives the taxon's contribution; the
 * contributions sum to the average between-group dissimilarity. Matches
 * `vegan::simper` (average, sd, ratio, ava, avb, cumsum).
 *
 * It is a decomposition, not a test: abundant and highly variable taxa rank
 * high by construction.
 */
import type { SimperResult, SimperRow } from './types.js';
import { mulberry32 } from './permanova.js';

export interface SimperOptions {
  /** Cap on between-group sample pairs; above it a seeded random subset is used. */
  maxPairs?: number;
  /** Keep at most this many taxa (by contribution). */
  maxTaxa?: number;
  seed?: number;
}

/**
 * @param matrix  taxa × samples abundances, row-major: matrix[t * nSamples + s]
 * @param groups  group label per sample
 */
export function computeSimper(
  matrix: Float64Array,
  nTaxa: number,
  nSamples: number,
  taxaNames: string[],
  groups: string[],
  groupA: string,
  groupB: string,
  opts: SimperOptions = {}
): SimperResult | null {
  const idxA: number[] = [], idxB: number[] = [];
  for (let s = 0; s < nSamples; s++) {
    if (groups[s] === groupA) idxA.push(s);
    else if (groups[s] === groupB) idxB.push(s);
  }
  const nA = idxA.length, nB = idxB.length;
  if (groupA === groupB || nA === 0 || nB === 0) return null;

  // Sparse view of the samples involved: profiles are mostly zeros, so each
  // pair only has to touch the taxa present in either sample.
  const used = [...idxA, ...idxB];
  const nz = new Map<number, Int32Array>();
  const total = new Map<number, number>();
  for (const s of used) {
    const present: number[] = [];
    let sum = 0;
    for (let t = 0; t < nTaxa; t++) {
      const v = matrix[t * nSamples + s];
      if (v > 0) { present.push(t); sum += v; }
    }
    nz.set(s, Int32Array.from(present));
    total.set(s, sum);
  }

  const sum = new Float64Array(nTaxa);
  const sumSq = new Float64Array(nTaxa);
  let pairs = 0;

  const addPair = (i: number, j: number) => {
    const denom = total.get(i)! + total.get(j)!;
    pairs++;
    if (denom <= 0) return; // two empty samples: dissimilarity 0, nothing to add
    const ti = nz.get(i)!, tj = nz.get(j)!;
    for (let a = 0; a < ti.length; a++) {
      const t = ti[a];
      const row = t * nSamples;
      const c = Math.abs(matrix[row + i] - matrix[row + j]) / denom;
      sum[t] += c;
      sumSq[t] += c * c;
    }
    for (let b = 0; b < tj.length; b++) {
      const t = tj[b];
      const row = t * nSamples;
      if (matrix[row + i] > 0) continue; // already counted above
      const c = matrix[row + j] / denom;
      sum[t] += c;
      sumSq[t] += c * c;
    }
  };

  const pairsTotal = nA * nB;
  const maxPairs = opts.maxPairs ?? 250_000;
  if (pairsTotal <= maxPairs) {
    for (const i of idxA) for (const j of idxB) addPair(i, j);
  } else {
    const rand = mulberry32(opts.seed ?? 20241211);
    for (let k = 0; k < maxPairs; k++) {
      addPair(idxA[Math.floor(rand() * nA)], idxB[Math.floor(rand() * nB)]);
    }
  }

  let overall = 0;
  for (let t = 0; t < nTaxa; t++) overall += sum[t] / pairs;

  const rows: SimperRow[] = [];
  for (let t = 0; t < nTaxa; t++) {
    if (sum[t] <= 0) continue;
    const average = sum[t] / pairs;
    const variance = pairs > 1 ? Math.max(0, (sumSq[t] - pairs * average * average) / (pairs - 1)) : 0;
    const sd = Math.sqrt(variance);
    let mA = 0, mB = 0;
    const row = t * nSamples;
    for (const s of idxA) mA += matrix[row + s];
    for (const s of idxB) mB += matrix[row + s];
    mA /= nA; mB /= nB;
    rows.push({
      taxon: taxaNames[t],
      average,
      percent: overall > 0 ? (average / overall) * 100 : 0,
      cumulative: 0,
      sd,
      ratio: sd > 0 ? average / sd : null,
      meanA: mA,
      meanB: mB,
      higherIn: mA === mB ? '' : mA > mB ? groupA : groupB
    });
  }
  rows.sort((a, b) => b.average - a.average);
  let cum = 0;
  for (const r of rows) { cum += r.percent; r.cumulative = cum; }

  const maxTaxa = opts.maxTaxa ?? 500;
  return {
    groupA, groupB, nA, nB,
    pairsUsed: pairs, pairsTotal,
    overall,
    nTaxaContributing: rows.length,
    rows: rows.slice(0, maxTaxa)
  };
}
