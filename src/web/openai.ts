import { GenerationRequest } from "./prompt";

const defaultBase = "https://api.openai.com/v1";

export function getOpenAIConfig() {
  const envKey = process.env.MJ_OPENAI_API_KEY || "";
  const envBase = (process.env.MJ_OPENAI_API_BASE || defaultBase).replace(/\/$/, "");
  const envModel = process.env.MJ_OPENAI_MODEL || "gpt-4o-mini";

  const key = (localStorage.getItem("mj_api_key") || envKey).trim();
  const base = (localStorage.getItem("mj_api_base") || envBase).replace(/\/$/, "");
  const model = (localStorage.getItem("mj_api_model") || envModel).trim();
  return { key, base, model };
}

export function setOpenAIConfig(partial: { key?: string; base?: string; model?: string }) {
  if (partial.key !== undefined) localStorage.setItem("mj_api_key", partial.key);
  if (partial.base !== undefined) localStorage.setItem("mj_api_base", partial.base);
  if (partial.model !== undefined) localStorage.setItem("mj_api_model", partial.model);
}

export async function promptToGenerationRequest(prompt: string): Promise<GenerationRequest | null> {
  const { key, base, model } = getOpenAIConfig();
  if (!key) {
    console.warn("OpenAI API key is empty. Returning null.");
    return null;
  }

  const system = `You convert natural language requests into a strict JSON for a procedural generation engine based on MarkovJunior.
Return ONLY JSON (no markdown, no commentary). Use this TypeScript interface exactly:
interface GenerationRequest {
  model: string;                 // e.g. "ModernHouse", "SeaVilla", "Escher"
  length?: number;               // X dimension
  width?: number;                // Y dimension
  height?: number;               // Z (stories)
  constraints?: {
    windowsFirstFloor?: number;  // ModernHouse: exact number of first-floor window panels
    stairs?: number;             // SeaVilla: exact number of stair columns
    footprintMaxPct?: number;    // Max ground-plan footprint in percent (0..100). Smaller => tinier footprint.
    slendernessMin?: number;     // Min slenderness: height / ((length+width)/2). Larger => more slender/tall relative to base.
    atrium?: boolean;            // Legacy simple flag for atrium
    features?: Array<
      | { type: "atrium"; minSlices?: number; minAreaPct?: number; position?: "center" | "offset" }
      | { type: "rooftopGarden"; minAreaPct?: number; connectivityMin?: number }
      | { type: "towers"; count?: number; countMin?: number; minHeight?: number; slendernessMin?: number }
      | { type: "bridge"; between?: "towers" | "masses"; minSpan?: number; z?: number | "auto" }
    >;
  };
  randomness?: {
    seed?: number;
    voteNoise?: number;          // e.g. 0..0.2
    maxTries?: number;           // number of acceptance attempts
  };
}

Rules:
- If the user mentions counts, ALWAYS include an appropriate constraints field (e.g., "5 stairs" => { constraints: { stairs: 5 } }).
- If the user asks for qualitative adjectives, translate them into sizes/constraints/features:
  - tiny/small/compact => prefer smaller length/width and set constraints.footprintMaxPct in [15..35] depending on model scale.
  - tall/vertical/high => increase height (stories). If explicit floors are given (e.g., 10 floors), set height accordingly; otherwise pick a tall but reasonable value for the model.
  - slender/slim/narrow => include constraints.slendernessMin (e.g., 0.9..1.4 depending on how strong the request is) and keep plan small.
  - wide/sprawling/large => choose larger length/width and omit footprintMaxPct.
  - atrium/void/courtyard => include a feature: { type: "atrium", minSlices: 3 } (and optionally position: "center").
  - rooftop garden/green roof => include a feature: { type: "rooftopGarden", minAreaPct: 10, connectivityMin: 0.6 }.
  - one/two/3 towers or "many towers" => include a feature: { type: "towers", count: N } or { countMin: N } if phrased as "many".
  - bridge (between towers/masses) => include a feature: { type: "bridge", between: "towers" | "masses", minSpan: 4, z: "auto" }.
- If the user OMITS size (length/width/height), CHOOSE dimensions that satisfy counts and adjective-derived constraints.
- Choose a model from [ModernHouse, SeaVilla, Escher] unless the user specifies another existing one.
- Only include fields that are relevant. If you choose size, include the numbers you chose.

Dimension heuristics (when not provided by user):
- SeaVilla with stairs = S:
  base length = max(12, 2*S + 8)
  base width  = max(8,  S + 6)
  base height = 4
  If adjectives apply:
   - tiny => reduce base length/width by ~25% (but keep >= 8x6) and set footprintMaxPct in [20..30].
   - tall => set height >= 8 unless explicitly provided by the user.
   - slender => set slendernessMin in [1.0..1.4].
   - atrium => set constraints.atrium = true.
- ModernHouse with windowsFirstFloor = W:
  length = max(9,  Math.ceil(1.5*W) + 4)
  width  = max(9,  Math.ceil(1.5*W) + 4)
  height = 4 (unless the user asks otherwise with floors/stories)
- Escher typically 2D: provide length,width and omit height or set height=1.

Examples (return as JSON object only):
// "Modern house 9x9x4 with 5 first-floor windows"
{ "model": "ModernHouse", "length": 9, "width": 9, "height": 4, "constraints": { "windowsFirstFloor": 5 } }

// "Sea villa 10x6x4 with 5 stairs"
{ "model": "SeaVilla", "length": 10, "width": 6, "height": 4, "constraints": { "stairs": 5 } }

// "a tall tiny villa with 10 floors"
{ "model": "SeaVilla", "height": 10, "constraints": { "footprintMaxPct": 25, "slendernessMin": 1.0 } }

// "many towers and a bridge between them, plus a rooftop garden"
{ "model": "SeaVilla", "constraints": {
  "features": [
    { "type": "towers", "countMin": 3, "minHeight": 8, "slendernessMin": 1.1 },
    { "type": "bridge", "between": "towers", "minSpan": 4, "z": "auto" },
    { "type": "rooftopGarden", "minAreaPct": 10, "connectivityMin": 0.6 }
  ]
} }`;

  const body = {
    model,
    messages: [
      { role: "system", content: system },
      { role: "user", content: prompt }
    ],
    response_format: { type: "json_object" }
  } as any;

  const res = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${key}`,
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const t = await res.text();
    console.error("OpenAI error:", res.status, t);
    return null;
  }
  const data = await res.json();
  const content = data?.choices?.[0]?.message?.content;
  if (!content) return null;
  try {
    const obj = JSON.parse(content);
    return obj as GenerationRequest;
  } catch (e) {
    console.error("Failed to parse JSON from OpenAI", e, content);
    return null;
  }
}
