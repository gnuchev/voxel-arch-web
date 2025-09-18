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

// Compute per-XY topmost solid height and simple stats
function computeRoofStats(state: Uint8Array, chars: string, FX: number, FY: number, FZ: number): { mean: number; p90: number } {
  const heights: number[] = [];
  for (let y=0; y<FY; y++) for (let x=0; x<FX; x++) {
    let h = 0;
    for (let z=FZ-1; z>=0; z--) {
      const ch = chars.charAt(state[idx(x,y,z,FX,FY)]);
      if (isSolidishChar(ch)) { h = z+1; break; }
    }
    heights.push(h);
  }
  const mean = heights.reduce((a,b)=>a+b,0) / heights.length;
  const sorted = heights.slice().sort((a,b)=>a-b);
  const qIndex = Math.floor(0.9 * (sorted.length-1));
  const p90 = sorted[Math.max(0, Math.min(sorted.length-1, qIndex))] || 0;
  return { mean, p90 };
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

// Label 3D connected components of "solidish" cells (6-neighborhood)
function labelSolidComponents3D(
  state: Uint8Array,
  chars: string,
  FX: number,
  FY: number,
  FZ: number
): { compId: Int32Array; comps: Array<{ id:number; minX:number;minY:number;minZ:number;maxX:number;maxY:number;maxZ:number; dx:number; dy:number; dz:number; voxels:number }> } {
  const N = FX * FY * FZ;
  const compId = new Int32Array(N);
  const comps: Array<{ id:number; minX:number;minY:number;minZ:number;maxX:number;maxY:number;maxZ:number; dx:number; dy:number; dz:number; voxels:number }> = [];
  let cur = 0;

  const getCh = (x:number,y:number,z:number) => chars.charAt(state[idx(x,y,z,FX,FY)]);
  const inb = (x:number,y:number,z:number) => x>=0 && y>=0 && z>=0 && x<FX && y<FY && z<FZ;

  for (let z=0; z<FZ; z++) for (let y=0; y<FY; y++) for (let x=0; x<FX; x++) {
    const p = idx(x,y,z,FX,FY);
    if (compId[p]) continue;
    const ch = getCh(x,y,z);
    if (!isSolidishChar(ch)) continue;
    cur++;
    let minX=x, minY=y, minZ=z, maxX=x, maxY=y, maxZ=z, vox=0;
    const q = [p];
    compId[p] = cur;
    while (q.length) {
      const curp = q.pop()!;
      const cx = curp % FX;
      const cy = ((curp / FX) | 0) % FY;
      const cz = (curp / (FX*FY)) | 0;
      vox++;
      if (cx<minX) minX=cx; if (cy<minY) minY=cy; if (cz<minZ) minZ=cz;
      if (cx>maxX) maxX=cx; if (cy>maxY) maxY=cy; if (cz>maxZ) maxZ=cz;
      const pushIf = (nx:number,ny:number,nz:number) => {
        if (!inb(nx,ny,nz)) return;
        const pi = idx(nx,ny,nz,FX,FY);
        if (compId[pi]) return;
        if (!isSolidishChar(getCh(nx,ny,nz))) return;
        compId[pi] = cur;
        q.push(pi);
      };
      pushIf(cx+1,cy,cz); pushIf(cx-1,cy,cz); pushIf(cx,cy+1,cz); pushIf(cx,cy-1,cz); pushIf(cx,cy,cz+1); pushIf(cx,cy,cz-1);
    }
    const dx = maxX - minX + 1;
    const dy = maxY - minY + 1;
    const dz = maxZ - minZ + 1;
    comps.push({ id: cur, minX, minY, minZ, maxX, maxY, maxZ, dx, dy, dz, voxels: vox });
  }

  return { compId, comps };
}

function detectTowersFromComps(
  comps: Array<{ id:number; dx:number; dy:number; dz:number }>,
  FZ: number,
  minHeight?: number,
  slenderMin?: number
): Set<number> {
  const out = new Set<number>();
  const H = minHeight ?? Math.max(4, Math.floor(FZ * 0.4));
  const S = slenderMin ?? 1.0;
  for (const c of comps) {
    const height = c.dz;
    const plan = (c.dx + c.dy) / 2;
    const sl = plan > 0 ? height / plan : 0;
    if (height >= H && sl >= S) out.add(c.id);
  }
  return out;
}

function detectRooftopGarden(
  state: Uint8Array,
  chars: string,
  FX: number,
  FY: number,
  FZ: number
): { areaPct: number; connPct: number } {
  const z = FZ - 1;
  const [largest, totalE] = largestConnectedOnChar2D(state, chars, FX, FY, z, 'E');
  const areaPct = (totalE / (FX * FY)) * 100;
  const connPct = totalE > 0 ? (largest / totalE) : 0;
  return { areaPct, connPct };
}

function detectBridge(
  state: Uint8Array,
  chars: string,
  FX: number,
  FY: number,
  FZ: number,
  compId: Int32Array,
  towerSet: Set<number> | null,
  f: any
): { count: number; maxSpan: number } {
  const inb = (x:number,y:number) => x>=0 && y>=0 && x<FX && y<FY;
  const isE = (x:number,y:number,z:number) => chars.charAt(state[idx(x,y,z,FX,FY)]) === 'E';
  const neighborSolids = (x:number,y:number,z:number): Set<number> => {
    const s = new Set<number>();
    const pushIf = (nx:number,ny:number) => {
      if (!inb(nx,ny)) return; const pi = idx(nx,ny,z,FX,FY); const id = compId[pi]; if (!id) return; if (towerSet && !towerSet.has(id)) return; s.add(id);
    };
    pushIf(x+1,y); pushIf(x-1,y); pushIf(x,y+1); pushIf(x,y-1);
    return s;
  };

  const zs: number[] = [];
  if (typeof f?.z === 'number') zs.push(Math.max(0, Math.min(FZ-1, f.z)));
  else { for (let z=0; z<FZ; z++) zs.push(z); }

  let total = 0; let maxSpan = 0;
  for (const z of zs) {
    // BFS E-components on this z
    const seen = new Uint8Array(FX*FY);
    for (let y=0; y<FY; y++) for (let x=0; x<FX; x++) {
      const p = x + y*FX;
      if (seen[p]) continue;
      if (!isE(x,y,z)) { seen[p] = 1; continue; }
      let minX=x, minY=y, maxX=x, maxY=y;
      const adj = new Set<number>();
      const q:number[] = [p]; seen[p]=1;
      while (q.length) {
        const cur = q.pop()!; const cx = cur % FX; const cy = (cur/FX)|0;
        if (cx<minX) minX=cx; if (cy<minY) minY=cy; if (cx>maxX) maxX=cx; if (cy>maxY) maxY=cy;
        // accumulate neighbor solids
        for (const id of neighborSolids(cx,cy,z)) adj.add(id);
        const pushIf=(nx:number,ny:number)=>{ if (!inb(nx,ny)) return; const pi = nx+ny*FX; if (seen[pi]) return; seen[pi]=1; if (isE(nx,ny,z)) q.push(pi); };
        pushIf(cx+1,cy); pushIf(cx-1,cy); pushIf(cx,cy+1); pushIf(cx,cy-1);
      }
      if (adj.size >= 2) {
        total++;
        const dx = maxX - minX + 1; const dy = maxY - minY + 1;
        const span = Math.sqrt((dx-1)*(dx-1) + (dy-1)*(dy-1));
        if (span > maxSpan) maxSpan = span;
      }
    }
  }
  return { count: total, maxSpan };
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
  const usableFloors: number[] = [];
  for (let z = 0; z < FZ; z++) {
    let ecount = 0;
    for (let y = 0; y < FY; y++) for (let x = 0; x < FX; x++) {
      const ch = chars.charAt(state[idx(x, y, z, FX, FY)]);
      if (ch === 'E') ecount++;
    }
    deckCountsByZ.push(ecount);
    if (ecount >= minDeckThresh) {
      usableFloors.push(z);
      const [largest, totalE] = largestConnectedOnChar2D(state, chars, FX, FY, z, 'E');
      const ratio = totalE > 0 ? largest / totalE : 1;
      minDeckConnRatio = Math.min(minDeckConnRatio, ratio);
      deckFloors++;
    }
  }

  // Ensure "all floors connected with stairs":
  // For each consecutive usable floor pair (z, z+1), require at least one angled link:
  // an 'o' at (x,y,z) and an 'o' at a 4-neighbor (x±1,y or x,y±1) on slice z+1.
  const isEAdj = (x:number,y:number,z:number) => {
    const isE = (xx:number,yy:number) => xx>=0 && yy>=0 && xx<FX && yy<FY && chars.charAt(state[idx(xx,yy,z,FX,FY)]) === 'E';
    return isE(x,y) || isE(x+1,y) || isE(x-1,y) || isE(x,y+1) || isE(x,y-1);
  };
  const hasStairLink = (z:number) => {
    if (z < 0 || z+1 >= FZ) return false;
    for (let y=0; y<FY; y++) for (let x=0; x<FX; x++) {
      if (chars.charAt(state[idx(x,y,z,FX,FY)]) !== 'o') continue;
      const candidates: [number,number][] = [[x+1,y],[x-1,y],[x,y+1],[x,y-1]];
      for (const [nx,ny] of candidates) {
        if (nx<0||ny<0||nx>=FX||ny>=FY) continue;
        if (chars.charAt(state[idx(nx,ny,z+1,FX,FY)]) === 'o') {
          if (isEAdj(x,y,z) && isEAdj(nx,ny,z+1)) return true;
        }
      }
    }
    return false;
  };
  let floorEdges = 0;
  let floorsReachable = usableFloors.length ? 1 : 0;
  if (usableFloors.length >= 2) {
    // Treat adjacency along consecutive z only; BFS across z using links
    const usableSet = new Set(usableFloors);
    const visited = new Set<number>();
    const q:number[] = [];
    const start = usableFloors[0];
    visited.add(start); q.push(start);
    // Precompute links between consecutive usable floors
    const links = new Map<number, boolean>();
    for (let i=0; i<usableFloors.length-1; i++) {
      const z = usableFloors[i];
      const z2 = usableFloors[i+1];
      if (z2 === z+1) {
        const ok = hasStairLink(z);
        if (ok) floorEdges++;
        links.set(z, ok);
      }
    }
    while (q.length) {
      const z = q.shift()!;
      const forward = z+1;
      const back = z-1;
      if (usableSet.has(forward) && links.get(z)) { if (!visited.has(forward)) { visited.add(forward); q.push(forward); } }
      if (usableSet.has(back) && links.get(back)) { if (!visited.has(back)) { visited.add(back); q.push(back); } }
    }
    floorsReachable = visited.size;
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
  const okFloorConn = usableFloors.length <= 1 ? true : (floorsReachable === usableFloors.length);

  const ok = okOccupancy && okDeck && okStairsAdj && okFloorConn;
  const details: Record<string, number> = {
    sv_occupancy_pct: Math.round(occupancy * 100),
    sv_deck_floors: deckFloors,
    sv_deck_conn_min_pct: Math.round(minDeckConnRatio * 100),
    sv_stair_adj_pct: Math.round(stairAdjRatio * 100),
    sv_floor_usable_count: usableFloors.length,
    sv_floor_edges: floorEdges,
    sv_floors_connected_pct: usableFloors.length ? Math.round((floorsReachable/usableFloors.length)*100) : 100,
  };
  // Also expose E counts per z for debugging
  deckCountsByZ.forEach((v, zi) => { details[`sv_E_z${zi}`] = v; });

  return { ok, details };
}

export function countSeaVillaStairs(state: Uint8Array, chars: string, FX: number, FY: number, FZ: number): number {
  // Count only walkable angled stair links: an 'o' at (x,y,z) and an 'o' at a 4-neighbor on z+1,
  // both adjacent to 'E' on their respective floors.
  const inb = (x:number,y:number) => x>=0 && y>=0 && x<FX && y<FY;
  const isO = (x:number,y:number,z:number) => chars.charAt(state[idx(x,y,z,FX,FY)]) === 'o';
  const isEAdj = (x:number,y:number,z:number) => {
    const isE = (xx:number,yy:number) => inb(xx,yy) && chars.charAt(state[idx(xx,yy,z,FX,FY)]) === 'E';
    return isE(x,y) || isE(x+1,y) || isE(x-1,y) || isE(x,y+1) || isE(x,y-1);
  };
  let links = 0;
  for (let z=0; z<FZ-1; z++) {
    for (let y=0; y<FY; y++) {
      for (let x=0; x<FX; x++) {
        if (!isO(x,y,z)) continue;
        const cand: [number,number][] = [[x+1,y],[x-1,y],[x,y+1],[x,y-1]];
        for (const [nx,ny] of cand) {
          if (!inb(nx,ny)) continue;
          if (isO(nx,ny,z+1) && isEAdj(x,y,z) && isEAdj(nx,ny,z+1)) {
            links++;
          }
        }
      }
    }
  }
  return links;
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

  if (name.includes("seavilla")) {
    const walkable = countSeaVillaStairs(state, chars, FX, FY, FZ);
    res.details.sv_stair_walkable_links = walkable;
    if (constraints?.stairs !== undefined) {
      res.details.stairs = walkable;
      if (walkable !== constraints.stairs) res.ok = false;
    }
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
    let comps: Array<{id:number;minX:number;minY:number;minZ:number;maxX:number;maxY:number;maxZ:number;dx:number;dy:number;dz:number;voxels:number}> = [];
    let towerIdSet: Set<number> | null = null;
    const roofStats = computeRoofStats(state, chars, FX, FY, FZ);
    res.details.roof_mean = Math.round(roofStats.mean);
    res.details.roof_p90 = Math.round(roofStats.p90);

    const ensureComps = () => {
      if (compId) return;
      const out = labelSolidComponents3D(state, chars, FX, FY, FZ);
      compId = out.compId;
      comps = out.comps;
    };

    const ensureTowers = (minHeight?: number, slenderMin?: number) => {
      ensureComps();
      // Dynamic minimum: at least (roof_p90 + margin), where margin ~ 15% of total height or >= 2
      const dynMin = Math.max(
        minHeight ?? 0,
        Math.round(roofStats.p90 + Math.max(2, Math.floor(FZ * 0.15)))
      );
      towerIdSet = detectTowersFromComps(comps, FZ, dynMin, slenderMin);
      res.details.tower_count = towerIdSet.size;
      // Tower stats for scoring/debugging
      let maxDz = 0, sumDz = 0;
      let n = 0;
      for (const c of comps) if (towerIdSet.has(c.id)) { maxDz = Math.max(maxDz, c.dz); sumDz += c.dz; n++; }
      res.details.tower_max_dz = maxDz;
      res.details.tower_avg_dz = n ? Math.round(sumDz / n) : 0;
      res.details.tower_minHeight_req = dynMin;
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
