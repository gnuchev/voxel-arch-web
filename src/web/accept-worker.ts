/*
  Accept worker: evaluates a subset of seeds for acceptance in parallel.
  It returns either the first accepted seed (with details), or when exhausted,
  the best-by-score seed with details.
*/

import { Loader } from "../loader";
import { Interpreter } from "../interpreter";
import { analyze } from "./analyzers";
import { GenerationRequest, normalizeRequest } from "./prompt";

// Tiny helpers duplicated from generate.ts to avoid circular imports
function setDimOnModelElement(emodel: Element, L: number, W: number, H: number) {
  emodel.setAttribute("length", String(L));
  emodel.setAttribute("width", String(W));
  emodel.setAttribute("height", String(H));
}
function setVoteNoiseOnWFC(emodel: Element, voteNoise: number | undefined) {
  if (voteNoise === undefined) return;
  for (const wfc of Array.from(emodel.getElementsByTagName("wfc"))) {
    wfc.setAttribute("voteNoise", String(voteNoise));
  }
}

function constraintScore(details: Record<string, number>, r: Required<GenerationRequest>) {
  let s = 0;
  if (typeof r.constraints?.windowsFirstFloor === 'number') {
    const d = Math.abs((details.windowsFirstFloor ?? 0) - r.constraints.windowsFirstFloor);
    s += d;
  }
  if (typeof r.constraints?.stairs === 'number') {
    const d = Math.abs((details.stairs ?? 0) - r.constraints.stairs);
    s += d;
  }
  if (typeof r.constraints?.footprintMaxPct === 'number') {
    const fp = details.footprintPct ?? 1000;
    if (fp > r.constraints.footprintMaxPct) s += (fp - r.constraints.footprintMaxPct);
  }
  if (typeof r.constraints?.slendernessMin === 'number') {
    const sl = typeof details.slenderness === 'number' ? details.slenderness : 0;
    if (sl < r.constraints.slendernessMin) s += (r.constraints.slendernessMin - sl) * 10;
  }
  if (r.constraints?.atrium === true) {
    const atrOk = (details.atrium ?? 0) > 0;
    if (!atrOk) s += 20;
  }
  return s;
}

// Worker messaging types
interface AcceptWorkerInput {
  req: GenerationRequest;
  baseSeed: number;
  workerIndex: number;
  concurrency: number;
}

interface AcceptedMsg { type: 'accepted'; seed: number; details: Record<string, number>; }
interface DoneMsg { type: 'done'; bestSeed: number; bestScore: number; bestDetails: Record<string, number>; }
interface ErrorMsg { type: 'error'; error: string; }

type OutMsg = AcceptedMsg | DoneMsg | ErrorMsg;

self.addEventListener('message', async (ev: MessageEvent<AcceptWorkerInput>) => {
  try {
    const { req, baseSeed, workerIndex, concurrency } = ev.data;
    const r = normalizeRequest(req);

    const modelPath = `models/${r.model}.xml`;
    const loaded = await Loader.xml(modelPath);
    if (!loaded) {
      (self as any).postMessage({ type: 'error', error: `Failed to load ${modelPath}` } as ErrorMsg);
      return;
    }
    const modelDoc = loaded.elem;
    setDimOnModelElement(modelDoc, r.length, r.width, r.height);
    setVoteNoiseOnWFC(modelDoc, r.randomness.voteNoise);

    const ip = await Interpreter.load(modelDoc, r.length, r.width, r.height);
    if (!ip) {
      (self as any).postMessage({ type: 'error', error: `Interpreter.load failed` } as ErrorMsg);
      return;
    }

    const maxTries = r.randomness.maxTries ?? 20;

    let bestSeed = baseSeed | 0;
    let bestDetails: Record<string, number> = {};
    let bestScore = Number.POSITIVE_INFINITY;

    for (let k = workerIndex; k < maxTries; k += Math.max(1, concurrency|0)) {
      const seed = (baseSeed + k) | 0;
      const iter = ip.run(seed, -1);
      let result = iter.next();
      while (!result.done) result = iter.next();

      const [state, chars, FX, FY, FZ] = ip.state();
      const ar = analyze(r.model, state, chars, FX, FY, FZ, r.constraints);

      // Track best attempt
      const score = constraintScore(ar.details, r);
      if (score < bestScore) {
        bestScore = score;
        bestSeed = seed;
        bestDetails = ar.details;
      }

      if (ar.ok) {
        (self as any).postMessage({ type: 'accepted', seed, details: ar.details } as AcceptedMsg);
        return;
      }
    }

    (self as any).postMessage({ type: 'done', bestSeed, bestScore, bestDetails } as DoneMsg);
  } catch (e: any) {
    (self as any).postMessage({ type: 'error', error: String(e?.message || e) } as ErrorMsg);
  }
});

export {};
