export type FeatureSpec =
  | { type: "atrium"; minSlices?: number; minAreaPct?: number; position?: "center" | "offset" }
  | { type: "rooftopGarden"; minAreaPct?: number; connectivityMin?: number }
  | { type: "towers"; count?: number; countMin?: number; minHeight?: number; slendernessMin?: number }
  | { type: "bridge"; between?: "towers" | "masses"; minSpan?: number; z?: number | "auto" };

export interface GenerationConstraints {
  windowsFirstFloor?: number;
  stairs?: number;
  footprintMaxPct?: number; // max ground footprint occupancy in percent (0..100)
  slendernessMin?: number;  // min slenderness ratio: height / ((length+width)/2)
  atrium?: boolean;         // legacy: require an internal vertical void (atrium)
  features?: FeatureSpec[]; // flexible feature requests
}

export interface GenerationRandomness {
  seed?: number;
  voteNoise?: number; // amplitude for tie-break noise in WFC
  maxTries?: number; // acceptance attempts
  concurrency?: number; // parallel workers for acceptance (>=1)
}

export interface GenerationRequest {
  model: string; // e.g., "ModernHouse", "SeaVilla"
  length?: number; // X
  width?: number;  // Y
  height?: number; // Z (stories)
  constraints?: GenerationConstraints;
  randomness?: GenerationRandomness;
}

export interface GenerationResponseMeta {
  seed: number;
  accepted: boolean;
  details: Record<string, number>;
}

export const DEFAULTS = {
  randomness: {
    voteNoise: 0.1,
    maxTries: 20,
    concurrency: 1,
  },
};

export function normalizeRequest(req: GenerationRequest): Required<GenerationRequest> {
  const model = req.model || "ModernHouse";
  const length = req.length ?? 9;
  const width = req.width ?? 9;
  const height = req.height ?? 4;
  const constraints = req.constraints ?? {};
  const randomness = {
    voteNoise: req.randomness?.voteNoise ?? DEFAULTS.randomness.voteNoise,
    maxTries: req.randomness?.maxTries ?? DEFAULTS.randomness.maxTries,
    concurrency: req.randomness?.concurrency ?? DEFAULTS.randomness.concurrency,
    seed: req.randomness?.seed ?? undefined,
  };
  return { model, length, width, height, constraints, randomness };
}

export function hash32(str: string) {
  let h = 5381 | 0;
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h) ^ str.charCodeAt(i);
  return h | 0;
}
