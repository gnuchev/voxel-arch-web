// Analyzer helpers

export type AnalyzerResult = {
  ok: boolean;
  details: Record<string, number>;
};

const idx = (x: number, y: number, z: number, FX: number, FY: number) => x + y * FX + z * FX * FY;

function count2DComponents(state: Uint8Array, chars: string, FX: number, FY: number, z: number, target: string) {
  const seen = new Uint8Array(FX * FY);
  const get = (x: number, y: number) => chars.charAt(state[idx(x, y, z, FX, FY)]) === target;
  let cc = 0;
  for (let y = 0; y < FY; y++) {
    for (let x = 0; x < FX; x++) {
      const p = x + y * FX;
      if (seen[p]) continue;
      if (!get(x, y)) { seen[p] = 1; continue; }
      cc++;
      const q: number[] = [p];
      seen[p] = 1;
      while (q.length) {
        const cur = q.pop()!;
        const cx = cur % FX;
        const cy = (cur / FX) | 0;
        const pushIf = (nx: number, ny: number) => {
          if (nx < 0 || ny < 0 || nx >= FX || ny >= FY) return;
          const pi = nx + ny * FX;
          if (seen[pi]) return;
          seen[pi] = 1;
          if (get(nx, ny)) q.push(pi);
        };
        pushIf(cx + 1, cy);
        pushIf(cx - 1, cy);
        pushIf(cx, cy + 1);
        pushIf(cx, cy - 1);
      }
    }
  }
  return cc;
}

function largestConnectedOnChar2D(state: Uint8Array, chars: string, FX: number, FY: number, z: number, target: string): [number, number] {
  const seen = new Uint8Array(FX * FY);
  const get = (x: number, y: number) => chars.charAt(state[idx(x, y, z, FX, FY)]) === target;
  let largest = 0, total = 0;
  for (let y = 0; y < FY; y++) for (let x = 0; x < FX; x++) if (get(x,y)) total++;
  for (let y = 0; y < FY; y++) {
    for (let x = 0; x < FX; x++) {
      const p = x + y * FX;
      if (seen[p]) continue;
      if (!get(x, y)) { seen[p] = 1; continue; }
      let size = 0;
      const q: number[] = [p];
      seen[p] = 1;
      while (q.length) {
        const cur = q.pop()!;
        size++;
        const cx = cur % FX;
        const cy = (cur / FX) | 0;
        const pushIf = (nx: number, ny: number) => {
          if (nx < 0 || ny < 0 || nx >= FX || ny >= FY) return;
          const pi = nx + ny * FX;
          if (seen[pi]) return;
          seen[pi] = 1;
          if (get(nx, ny)) q.push(pi);
        };
        pushIf(cx + 1, cy);
        pushIf(cx - 1, cy);
        pushIf(cx, cy + 1);
        pushIf(cx, cy - 1);
      }
      if (size > largest) largest = size;
    }
  }
  return [largest, total];
}

// --- Generic feature analyzers ---
function isSolidishChar(ch: string) {
  return ch !== '.' && ch !== 'W';
}

export function computeFootprintPct(state: Uint8Array, chars: string, FX: number, FY: number, FZ: number): number {
  let footprint = 0;
  for (let y = 0; y < FY; y++) for (let x = 0; x < FX; x++) {
    let solid = false;
    for (let z = 0; z < FZ && !solid; z++) {
      const ch = chars.charAt(state[idx(x,y,z,FX,FY)]);
      if (isSolidishChar(ch)) solid = true;
    }
    if (solid) footprint++;
  }
  return Math.round((footprint / (FX * FY)) * 100);
}

export function computeSlenderness(FX: number, FY: number, FZ: number): number {
  const meanPlan = (FX + FY) / 2;
  return meanPlan > 0 ? (FZ / meanPlan) : 0;
}

export function detectAtrium(state: Uint8Array, chars: string, FX: number, FY: number, FZ: number): { present: boolean, slices: number } {
  // Heuristic: find interior empty components ('.') that do NOT touch border on a slice,
  // count how many slices have such a component above a small size. If >=3 slices -> atrium present.
  const minSize = Math.max(6, Math.floor(0.02 * FX * FY));
  let slices = 0;
  for (let z = 0; z < FZ; z++) {
    const seen = new Uint8Array(FX * FY);
    const get = (x:number,y:number) => chars.charAt(state[idx(x,y,z,FX,FY)]) === '.';
    for (let y = 0; y < FY; y++) {
      for (let x = 0; x < FX; x++) {
        const p = x + y * FX;
        if (seen[p]) continue;
        if (!get(x,y)) { seen[p]=1; continue; }
        // BFS empty component; track border touch and size
        let size = 0; let touchesBorder = false;
        const q:number[] = [p]; seen[p]=1;
        while (q.length) {
          const cur = q.pop()!; size++;
          const cx = cur % FX; const cy = (cur/FX)|0;
          if (cx===0 || cy===0 || cx===FX-1 || cy===FY-1) touchesBorder = true;
          const pushIf=(nx:number,ny:number)=>{
            if (nx<0||ny<0||nx>=FX||ny>=FY) return; const pi=nx+ny*FX; if (seen[pi]) return; seen[pi]=1; if (get(nx,ny)) q.push(pi);
          };
          pushIf(cx+1,cy); pushIf(cx-1,cy); pushIf(cx,cy+1); pushIf(cx,cy-1);
        }
        if (!touchesBorder && size >= minSize) { slices++; x=FX; y=FY; break; }
      }
    }
  }
  return { present: slices >= Math.min(3, Math.max(1, Math.floor(FZ/3))), slices };
}

export function analyzeSeaVillaQuality(state: Uint8Array, chars: string, FX: number, FY: number, FZ: number): AnalyzerResult {
  const total = FX * FY * FZ;
  let solidish = 0;
  let deckFloors = 0;
  let minDeckConnRatio = 1;
  const deckCountsByZ: number[] = [];

  // Define symbol roles (heuristic):
  const isEmpty = (ch: string) => ch === '.';
  const isWater = (ch: string) => ch === 'W';
  const isSolidish = (ch: string) => !isEmpty(ch) && !isWater(ch); // count everything except '.' and water

  for (let i = 0; i < state.length; i++) {
    const ch = chars.charAt(state[i]);
    if (isSolidish(ch)) solidish++;
  }
  const occupancy = solidish / total; // [0..1]

  // Deck connectivity by 'E' per floor
  const minDeckThresh = Math.max(8, Math.floor((FX * FY) * 0.02));
  for (let z = 0; z < FZ; z++) {
    let ecount = 0;
    for (let y = 0; y < FY; y++) for (let x = 0; x < FX; x++) {
      const ch = chars.charAt(state[idx(x, y, z, FX, FY)]);
      if (ch === 'E') ecount++;
    }
    deckCountsByZ.push(ecount);
    if (ecount >= minDeckThresh) {
      const [largest, totalE] = largestConnectedOnChar2D(state, chars, FX, FY, z, 'E');
      const ratio = totalE > 0 ? largest / totalE : 1;
      minDeckConnRatio = Math.min(minDeckConnRatio, ratio);
      deckFloors++;
    }
  }

  // Stairs adjacency: each 'o' column should be adjacent to some 'E' in any z on same XY or 4-neighbors
  let stairCount = 0, stairAdjGood = 0;
  for (let y = 0; y < FY; y++) for (let x = 0; x < FX; x++) {
    let hasO = false;
    for (let z = 0; z < FZ && !hasO; z++) if (chars.charAt(state[idx(x,y,z,FX,FY)]) === 'o') hasO = true;
    if (!hasO) continue;
    stairCount++;
    let ok = false;
    for (let z = 0; z < FZ && !ok; z++) {
      const isE = (xx:number,yy:number) => xx>=0 && yy>=0 && xx<FX && yy<FY && chars.charAt(state[idx(xx,yy,z,FX,FY)]) === 'E';
      ok = isE(x,y) || isE(x+1,y) || isE(x-1,y) || isE(x,y+1) || isE(x,y-1);
    }
    if (ok) stairAdjGood++;
  }
  const stairAdjRatio = stairCount ? stairAdjGood / stairCount : 1;

  // Quality thresholds (tunable)
  const okOccupancy = occupancy >= 0.08 && occupancy <= 0.7;
  const okDeck = deckFloors >= 1 && minDeckConnRatio >= 0.6;
  const okStairsAdj = stairAdjRatio >= 0.8; // allow a few failures

  const ok = okOccupancy && okDeck && okStairsAdj;
  const details: Record<string, number> = {
    sv_occupancy_pct: Math.round(occupancy * 100),
    sv_deck_floors: deckFloors,
    sv_deck_conn_min_pct: Math.round(minDeckConnRatio * 100),
    sv_stair_adj_pct: Math.round(stairAdjRatio * 100),
  };
  // Also expose E counts per z for debugging
  deckCountsByZ.forEach((v, zi) => { details[`sv_E_z${zi}`] = v; });

  return { ok, details };
}

export function countSeaVillaStairs(state: Uint8Array, chars: string, FX: number, FY: number, FZ: number): number {
  // Heuristic tuned to SeaVilla.xml pipeline:
  // - 'O' is converted to 'o' later (see PRL in="O" out="o").
  // - 'i' becomes 'E' at the end (final colors). Ladders/stairs go through 'i'.
  // We count XY columns that contain both 'o' and 'E' across any Z slices.
  let total = 0;
  for (let y = 0; y < FY; y++) {
    for (let x = 0; x < FX; x++) {
      let hasO = false;
      let hasE = false;
      for (let z = 0; z < FZ && !(hasO && hasE); z++) {
        const ch = chars.charAt(state[idx(x, y, z, FX, FY)]);
        if (ch === 'o') hasO = true;
        if (ch === 'E') hasE = true;
      }
      if (hasO && hasE) total++;
    }
  }
  return total;
}

export function countModernHouseWindowsFirstFloor(state: Uint8Array, chars: string, FX: number, FY: number, FZ: number) {
  // target symbol for windows in final mapping is 'U'
  let firstZ = 0;
  for (let z = 0; z < FZ; z++) {
    let any = false;
    for (let y = 0; y < FY && !any; y++)
      for (let x = 0; x < FX && !any; x++) {
        const ch = chars.charAt(state[idx(x, y, z, FX, FY)]);
        if (ch === 'U') any = true;
      }
    if (any) { firstZ = z; break; }
  }
  const zEnd = Math.min(FZ - 1, firstZ + (FZ > 2 ? 1 : 0));
  let total = 0;
  for (let z = firstZ; z <= zEnd; z++) total += count2DComponents(state, chars, FX, FY, z, 'U');
  return total;
}

export function analyze(modelName: string, state: Uint8Array, chars: string, FX: number, FY: number, FZ: number, constraints: any): AnalyzerResult {
  const name = modelName.toLowerCase();
  const res: AnalyzerResult = { ok: true, details: {} };

  if (constraints?.windowsFirstFloor !== undefined && name.includes("modernhouse")) {
    const val = countModernHouseWindowsFirstFloor(state, chars, FX, FY, FZ);
    res.details.windowsFirstFloor = val;
    if (val !== constraints.windowsFirstFloor) res.ok = false;
  }

  if (constraints?.stairs !== undefined && name.includes("seavilla")) {
    const val = countSeaVillaStairs(state, chars, FX, FY, FZ);
    res.details.stairs = val;
    if (val !== constraints.stairs) res.ok = false;
  }

  // SeaVilla quality checks always apply (connectivity + coverage + per-floor deck checks)
  if (name.includes("seavilla")) {
    const q = analyzeSeaVillaQuality(state, chars, FX, FY, FZ);
    // Merge details
    Object.assign(res.details, q.details);
    res.ok = res.ok && q.ok;
  }

  // Generic constraints: footprint, slenderness, atrium
  const footprintPct = computeFootprintPct(state, chars, FX, FY, FZ);
  const slenderness = computeSlenderness(FX, FY, FZ);
  const atr = detectAtrium(state, chars, FX, FY, FZ);
  res.details.footprintPct = footprintPct;
  res.details.slenderness = Number(slenderness.toFixed(2));
  res.details.atrium = atr.present ? 1 : 0;
  res.details.atriumSlices = atr.slices;
  if (typeof constraints?.footprintMaxPct === 'number') {
    if (footprintPct > constraints.footprintMaxPct) res.ok = false;
  }
  if (typeof constraints?.slendernessMin === 'number') {
    if (slenderness < constraints.slendernessMin) res.ok = false;
  }
  if (constraints?.atrium === true) {
    if (!atr.present) res.ok = false;
  }

  // Feature specs (optional, flexible)
  const features = constraints?.features as Array<any> | undefined;
  if (features && features.length) {
    // Precompute solids 3D labels once if any feature might need them
    let compId: Int32Array | null = null;
    let comps: Array<{minX:number;minY:number;minZ:number;maxX:number;maxY:number;maxZ:number;dx:number;dy:number;dz:number;voxels:number}> = [];
    let towerIdSet: Set<number> | null = null;

    const ensureComps = () => {
      if (compId) return;
      const out = labelSolidComponents3D(state, chars, FX, FY, FZ);
      compId = out.compId;
      comps = out.comps;
    };

    const ensureTowers = (minHeight?: number, slenderMin?: number) => {
      ensureComps();
      towerIdSet = detectTowersFromComps(comps, minHeight, slenderMin);
      res.details.tower_count = towerIdSet.size;
    };

    for (const f of features) {
      if (!f || typeof f.type !== 'string') continue;
      switch (f.type) {
        case 'atrium': {
          const needSlices = typeof f.minSlices === 'number' ? f.minSlices : undefined;
          if (needSlices !== undefined && atr.slices < needSlices) res.ok = false;
          if (!atr.present) res.ok = false;
          break;
        }
        case 'rooftopGarden': {
          const roof = detectRooftopGarden(state, chars, FX, FY, FZ);
          res.details.roof_E_area_pct = Math.round(roof.areaPct);
          res.details.roof_E_conn_pct = Math.round(roof.connPct * 100);
          if (typeof f.minAreaPct === 'number' && roof.areaPct + 1e-6 < f.minAreaPct) res.ok = false;
          if (typeof f.connectivityMin === 'number' && roof.connPct + 1e-6 < f.connectivityMin) res.ok = false;
          break;
        }
        case 'towers': {
          ensureTowers(f.minHeight, f.slendernessMin);
          if (typeof f.count === 'number') {
            if ((res.details.tower_count || 0) !== f.count) res.ok = false;
          }
          if (typeof f.countMin === 'number') {
            if ((res.details.tower_count || 0) < f.countMin) res.ok = false;
          }
          break;
        }
        case 'bridge': {
          ensureComps();
          if (f.between === 'towers') {
            ensureTowers();
          }
          const towerSet = (f.between === 'towers') ? (towerIdSet || new Set<number>()) : null;
          const br = detectBridge(state, chars, FX, FY, FZ, compId!, towerSet, f);
          res.details.bridge_count = br.count;
          res.details.bridge_max_span = br.maxSpan;
          if (br.count <= 0) res.ok = false;
          if (typeof f.minSpan === 'number' && br.maxSpan + 1e-6 < f.minSpan) res.ok = false;
          break;
        }
        default:
          break;
      }
    }
  }

  return res;
}

export type SymbolHistogram = {
  total: number;
  byChar: Record<string, number>;
  byZ: Array<Record<string, number>>; // per-slice histograms
};

export function buildSymbolHistogram(state: Uint8Array, chars: string, FX: number, FY: number, FZ: number): SymbolHistogram {
  const byChar: Record<string, number> = {};
  const byZ: Array<Record<string, number>> = [];
  const total = FX * FY * FZ;
  for (let z = 0; z < FZ; z++) {
    const hz: Record<string, number> = {};
    for (let y = 0; y < FY; y++)
      for (let x = 0; x < FX; x++) {
        const ch = chars.charAt(state[idx(x, y, z, FX, FY)]);
        byChar[ch] = (byChar[ch] || 0) + 1;
        hz[ch] = (hz[ch] || 0) + 1;
      }
    byZ.push(hz);
  }
  return { total, byChar, byZ };
}
