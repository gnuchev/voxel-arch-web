import { Loader } from "../loader";
import { Helper } from "../helpers/helper";
import { Interpreter } from "../interpreter";
import { analyze, buildSymbolHistogram } from "./analyzers";
import { GenerationRequest, GenerationResponseMeta, normalizeRequest } from "./prompt";

function setDimOnModelElement(emodel: Element, L: number, W: number, H: number) {
  emodel.setAttribute("length", String(L));
  emodel.setAttribute("width", String(W));
  emodel.setAttribute("height", String(H));
}

async function generateFromPromptParallel(
  r: Required<GenerationRequest>,
  baseSeed: number,
  concurrency: number,
  onProgress?: (p: AcceptanceProgress) => void
): Promise<{meta: GenerationResponseMeta, state: Uint8Array, chars: string, FX: number, FY: number, FZ: number} | null> {
  // Spawn workers, each explores seeds in strides of N.
  type WorkerMsg = { type: 'accepted'; seed: number; details: Record<string, number> }
                 | { type: 'done'; bestSeed: number; bestScore: number; bestDetails: Record<string, number> }
                 | { type: 'error'; error: string };

  const workers: Worker[] = [];
  const promises: Promise<WorkerMsg>[] = [];
  for (let i = 0; i < concurrency; i++) {
    const w = new Worker(new URL('./accept-worker.ts', import.meta.url), { type: 'module' });
    workers.push(w);
    const p = new Promise<WorkerMsg>((resolve) => {
      w.onmessage = (ev: MessageEvent<WorkerMsg>) => resolve(ev.data);
      w.onerror = () => resolve({ type: 'error', error: 'worker error' });
      (w as any).postMessage({ req: r, baseSeed, workerIndex: i, concurrency });
    });
    promises.push(p);
  }

  // Race: if any returns accepted, stop others.
  let acceptedSeed: number | null = null;
  let acceptedDetails: Record<string, number> = {};
  let bestSeed: number | null = null;
  let bestScore = Number.POSITIVE_INFINITY;
  let bestDetails: Record<string, number> = {};

  for (let i = 0; i < promises.length; i++) {
    try {
      const msg = await promises[i];
      if (msg.type === 'accepted') {
        acceptedSeed = msg.seed;
        acceptedDetails = msg.details;
        break;
      } else if (msg.type === 'done') {
        if (msg.bestScore < bestScore) {
          bestScore = msg.bestScore;
          bestSeed = msg.bestSeed;
          bestDetails = msg.bestDetails;
        }
      } else if (msg.type === 'error') {
        console.error('accept worker error:', msg.error);
      }
    } catch (e) {
      console.error('accept worker failed:', e);
    }
  }

  // Terminate all workers
  workers.forEach((w) => {
    try { w.terminate(); } catch {}
  });

  const seedToUse = (acceptedSeed ?? bestSeed ?? baseSeed) | 0;

  // Load and run the model once to produce the final state for the chosen seed
  const loaded = await Loader.xml(`models/${r.model}.xml`);
  if (!loaded) { console.error('Failed to load model'); return null; }
  const modelDoc = loaded.elem;
  setDimOnModelElement(modelDoc, r.length, r.width, r.height);
  if (r.randomness.voteNoise !== undefined) setVoteNoiseOnWFC(modelDoc, r.randomness.voteNoise as number);
  const ip = await Interpreter.load(modelDoc, r.length, r.width, r.height);
  if (!ip) return null;

  const iter = ip.run(seedToUse, -1);
  let result = iter.next();
  while (!result.done) result = iter.next();
  const [state, chars, FX, FY, FZ] = ip.state();
  const ar = analyze(r.model, state, chars, FX, FY, FZ, r.constraints);
  onProgress?.({ tryIndex: r.randomness.maxTries ?? 0, maxTries: r.randomness.maxTries ?? 0, seed: seedToUse, details: ar.details, accepted: !!acceptedSeed });
  return { meta: { seed: seedToUse, accepted: !!acceptedSeed, details: ar.details }, state, chars, FX, FY, FZ };
}

function setVoteNoiseOnWFC(emodel: Element, voteNoise: number) {
  for (const wfc of Helper.childrenByTag(emodel, "wfc")) {
    (wfc as Element).setAttribute("voteNoise", String(voteNoise));
  }
}

export type AcceptanceProgress = {
  tryIndex: number; // 1-based
  maxTries: number;
  seed: number;
  details: Record<string, number>;
  accepted: boolean;
};

export async function generateFromPrompt(
  req: GenerationRequest,
  onProgress?: (p: AcceptanceProgress) => void
): Promise<{meta: GenerationResponseMeta, state: Uint8Array, chars: string, FX: number, FY: number, FZ: number} | null> {
  const r = normalizeRequest(req);

  // Parallel acceptance path
  const concurrency = Math.max(1, (r.randomness.concurrency ?? 1) | 0);
  // Determine base seed: fixed if provided; otherwise fresh random per invocation
  const random32 = () => {
    if (typeof crypto !== 'undefined' && (crypto as any).getRandomValues) {
      const u = new Uint32Array(1);
      (crypto as any).getRandomValues(u);
      return u[0] | 0;
    }
    return ((Date.now() ^ (Math.random() * 0x7fffffff)) | 0);
  };
  const baseSeed = (r.randomness.seed !== undefined) ? (r.randomness.seed | 0) : random32();

  if (concurrency > 1) {
    return await generateFromPromptParallel(r, baseSeed, concurrency, onProgress);
  }

  // Load the actual model XML file
  const modelPath = `models/${r.model}.xml`;
  const loaded = await Loader.xml(modelPath);
  if (!loaded) {
    console.error(`Failed to load ${modelPath}`);
    return null;
  }
  const modelDoc = loaded.elem;

  setDimOnModelElement(modelDoc, r.length, r.width, r.height);
  if (r.randomness.voteNoise !== undefined) setVoteNoiseOnWFC(modelDoc, r.randomness.voteNoise);

  // Load interpreter with custom dims
  const ip = await Interpreter.load(modelDoc, r.length, r.width, r.height);
  if (!ip) return null;

  // Base seed and acceptance loop
  // baseSeed already determined above
  const maxTries = r.randomness.maxTries ?? 20;
  const isLocalDebug = typeof location !== 'undefined' && location.hostname === 'localhost';

  const constraintScore = (details: Record<string, number>) => {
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
      if (sl < r.constraints.slendernessMin) s += (r.constraints.slendernessMin - sl) * 10; // weighted
    }
    if (r.constraints?.atrium === true) {
      const atrOk = (details.atrium ?? 0) > 0;
      if (!atrOk) s += 20; // strong penalty if missing
    }
    return s;
  };

  let bestSeed = baseSeed;
  let bestDetails: Record<string, number> = {};
  let bestScore = Number.POSITIVE_INFINITY;

  for (let k = 0; k < maxTries; k++) {
    const seed = (baseSeed + k) | 0;
    const iter = ip.run(seed, -1);
    let result = iter.next();
    while (!result.done) result = iter.next();

    const [state, chars, FX, FY, FZ] = ip.state();
    const ar = analyze(r.model, state, chars, FX, FY, FZ, r.constraints);

    // progress + debug logging
    onProgress?.({ tryIndex: k + 1, maxTries, seed, details: ar.details, accepted: ar.ok });
    if (isLocalDebug) {
      const tag = `[accept ${k + 1}/${maxTries}] seed=${seed}`;
      // Summarize constraints and analyzer results
      console.debug(tag, { constraints: r.constraints || {}, details: ar.details, accepted: ar.ok });
      const name = r.model.toLowerCase();
      if (name.includes('seavilla') && typeof r.constraints?.stairs === 'number') {
        const hist = buildSymbolHistogram(state, chars, FX, FY, FZ);
        const oCount = hist.byChar['o'] || 0;
        const eCount = hist.byChar['E'] || 0;
        console.debug(tag + " seavilla symbols", {
          total: hist.total,
          o_total: oCount,
          E_total: eCount,
          o_byZ: hist.byZ.map((hz) => hz['o'] || 0),
          E_byZ: hist.byZ.map((hz) => hz['E'] || 0)
        });
      }
    }

    // Track best attempt by constraint distance
    const score = constraintScore(ar.details);
    if (score < bestScore) {
      bestScore = score;
      bestSeed = seed;
      bestDetails = ar.details;
    }

    if (ar.ok) {
      return { meta: { seed, accepted: true, details: ar.details }, state, chars, FX, FY, FZ };
    }
  }

  // fallback (return last)
  // fallback (return best)
  if (isLocalDebug) {
    console.debug(`[accept best] seed=${bestSeed} score=${bestScore}`, { bestDetails });
  }
  const seed = bestSeed | 0;
  const iter = ip.run(seed, -1);
  let result = iter.next();
  while (!result.done) result = iter.next();
  const [state, chars, FX, FY, FZ] = ip.state();
  const ar = analyze(r.model, state, chars, FX, FY, FZ, r.constraints);
  onProgress?.({ tryIndex: maxTries, maxTries, seed, details: ar.details, accepted: false });
  if (isLocalDebug) {
    console.debug(`[accept final] seed=${seed}`, { constraints: r.constraints || {}, details: ar.details, accepted: false });
  }
  return { meta: { seed, accepted: false, details: ar.details }, state, chars, FX, FY, FZ };
}
