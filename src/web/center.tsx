/*
    type GalleryItem = { seed: number; img: string; score: number; accepted: boolean; details: Record<string, number> };
    const [gallery, setGallery] = useState<GalleryItem[]>([]);
    const [selectedSeed, setSelectedSeed] = useState<number | null>(null);

    const renderThumb = async (state: Uint8Array, chars: string, FX: number, FY: number, FZ: number) => {
        // Create an offscreen renderer for thumbnail
        const palette = model?.renderer?.palette;
        const thumbR = FZ > 1 ? new IsometricRenderer() : new BitmapRenderer();
        try {
            thumbR.palette = palette;
            thumbR.setCharacters(chars);
            thumbR.update(FX, FY, FZ);
            thumbR.render(state);
            const url = (thumbR.canvas as HTMLCanvasElement).toDataURL("image/png");
            return url;
        } finally {
            try { thumbR.dispose(); } catch {}
        }
    };

    const showSeedOnMain = async (req: any, seed: number, opts?: { recordHistory?: boolean }) => {
        setBusy(true);
        setStatus(`Rendering seed ${seed}...`);
        try {
            // Ensure model loaded
            if (!prog.instance || prog.instance.name !== req.model) {
                const newModel = Program.load(req.model);
                const ok = await newModel?.load();
                if (!ok) { setStatus(`Failed to load model ${req.model}`); setBusy(false); return; }
            }
            const out = await generateForSeed(req, seed);
            if (!out) { setStatus("Render failed"); return; }
            const [state, chars, FX, FY, FZ] = [out.state, out.chars, out.FX, out.FY, out.FZ];
            model.renderer.setCharacters(chars);
            model.renderer.update(FX, FY, FZ);
            model.renderer.render(state);
            setMeta(out.meta);
            setDetails(out.meta.details || {});
            setSelectedSeed(seed);
            setStatus(out.meta.accepted ? `Accepted seed ${seed}` : `Closest seed ${seed}`);

            // history disabled in simplified UI
        } catch (e) {
            console.error(e);
            setStatus("Error");
        } finally {
            setBusy(false);
        }
    };

    const buildTop4 = async (req: any) => {
        setBusy(true);
        setStatus("Searching top 4 candidates...");
        try {
            const top = await searchTopSeeds(req, 4, (p) => {
                setStatus(`Scan ${p.tryIndex}/${p.maxTries} • seed ${p.seed}`);
            });
            let items: GalleryItem[] = [];
            try {
                for (const t of top) {
                    const out = await generateForSeed(req, t.seed);
                    if (!out) continue;
                    const img = await renderThumb(out.state, out.chars, out.FX, out.FY, out.FZ);
                    items.push({ seed: t.seed, img, score: t.score, accepted: t.accepted, details: out.meta.details || {} });
                }
            } catch {}
            // Fallback if nothing came back
            if (!items.length) {
                const base = (req.randomness?.seed ?? (Date.now()|0)) | 0;
                const offsets = [0, 1, 2, 3, 4, 5, 6, 7];
                for (const i of offsets) {
                    const out = await generateForSeed(req, (base + i) | 0);
                    if (!out) continue;
                    const img = await renderThumb(out.state, out.chars, out.FX, out.FY, out.FZ);
                    items.push({ seed: out.meta.seed, img, score: i, accepted: out.meta.accepted, details: out.meta.details || {} });
                    if (items.length >= 4) break;
                }
            }
            setGallery(items);
            (window as any).__MJ_TOP4 = items;
            // Publish as a generation group for the right panel
            try {
                const w: any = window as any;
                w.__MJ_GENERATIONS = Array.isArray(w.__MJ_GENERATIONS) ? w.__MJ_GENERATIONS : [];
                const batch = { id: `${req.model}_${Date.now()}`,
                                time: Date.now(),
                                model: req.model,
                                req: JSON.parse(JSON.stringify(req)),
                                items };
                w.__MJ_GENERATIONS.unshift(batch);
                window.dispatchEvent(new CustomEvent('mj-generations-updated'));
            } catch {}
            window.dispatchEvent(new CustomEvent('mj-top4-updated'));
            if (items[0]) await showSeedOnMain(req, items[0].seed, { recordHistory: false });
        } catch (e) {
            console.error(e);
            setStatus("Top-4 failed");
        } finally {
            setBusy(false);
        }
    };

    const buildVariations = async (mode: "slight" | "strong") => {
        if (!lastReq || selectedSeed === null) { setStatus("Select a base result first"); return; }
        setBusy(true);
        setStatus(mode === "slight" ? "Searching slight variations..." : "Searching strong variations...");
        try {
            const reqBase = JSON.parse(JSON.stringify(lastReq));
            const seeds: number[] = [];
            if (mode === "slight") {
                const offsets = [-3,-2,-1,1,2,3,4,-4];
                for (const d of offsets) seeds.push((selectedSeed + d) | 0);
                // jitter voteNoise slightly
                if (!reqBase.randomness) reqBase.randomness = {};
                const vn = typeof reqBase.randomness.voteNoise === 'number' ? reqBase.randomness.voteNoise : 0.05;
                reqBase.randomness.voteNoise = Math.max(0, Math.min(0.3, vn + 0.02));
            } else {
                // strong: 16 fresh seeds
                for (let i=0;i<16;i++) seeds.push(((Math.random()*0x7fffffff)|0));
                if (!reqBase.randomness) reqBase.randomness = {};
                reqBase.randomness.voteNoise = 0.12 + Math.random()*0.12;
            }
            // Score and choose best 4
            const scored: GalleryItem[] = [];
            for (const s of seeds) {
                const out = await generateForSeed(reqBase, s);
                if (!out) continue;
                const img = await renderThumb(out.state, out.chars, out.FX, out.FY, out.FZ);
                const score = 0; // compute similar to generate.ts? We can use details distance approx via searchTopSeeds path
                // quick score recompute: reuse searchTopSeeds by calling for 1 try is heavy; use simple placeholder: prefer accepted true
                const sc = (out.meta.accepted ? 0 : 1000);
                scored.push({ seed: out.meta.seed, img, score: sc, accepted: out.meta.accepted, details: out.meta.details || {} });
            }
            scored.sort((a,b)=> a.score - b.score);
            const best = scored.slice(0,4);
            setGallery(best);
            (window as any).__MJ_TOP4 = best;
            window.dispatchEvent(new CustomEvent('mj-top4-updated'));
            if (best[0]) await showSeedOnMain(reqBase, best[0].seed);
        } catch (e) {
            console.error(e);
            setStatus("Variation search failed");
        } finally {
            setBusy(false);
        }
    };
*/
import { saveAs } from "file-saver";
import { observer } from "mobx-react-lite";
import { useContext, useEffect, useRef, useState } from "react";
import ReactTooltip from "react-tooltip";
import { ProgramContext } from ".";
import { Program } from "./program";
import { DEFAULTS } from "./prompt";
import { VoxelPathTracer, IsometricRenderer, BitmapRenderer } from "../render";
import { promptToGenerationRequest, getOpenAIConfig, setOpenAIConfig } from "./openai";
import { searchTopSeeds, generateForSeed } from "./generate";
import { GenerationResponseMeta } from "./prompt";

const debug = location.hostname === "localhost";
const rtx = VoxelPathTracer.supported;

export const ControlPanel = observer(() => {
    const prog = useContext(ProgramContext);

    const model = prog.instance;
    const [busy, setBusy] = useState(false);
    const [status, setStatus] = useState<string>("");
    const promptRef = useRef<HTMLTextAreaElement>();
    const [meta, setMeta] = useState<GenerationResponseMeta | null>(null);
    const [lastReq, setLastReq] = useState<any | null>(null);
    const [details, setDetails] = useState<Record<string, number>>({});
    const [apiKey, setApiKey] = useState<string>("");
    const [apiBase, setApiBase] = useState<string>("");
    const [apiModel, setApiModel] = useState<string>("");
    const [seedText, setSeedText] = useState<string>("");
    const [voteNoiseText, setVoteNoiseText] = useState<string>(String(DEFAULTS.randomness.voteNoise));
    const [maxTriesText, setMaxTriesText] = useState<string>(String(DEFAULTS.randomness.maxTries));
    const [concurrencyText, setConcurrencyText] = useState<string>(String(Math.min(4, (navigator as any)?.hardwareConcurrency || 2)));

    // Gallery and variation state
    type GalleryItem = { seed: number; img: string; score: number; accepted: boolean; details: Record<string, number> };
    const [gallery, setGallery] = useState<GalleryItem[]>([]);
    const [selectedSeed, setSelectedSeed] = useState<number | null>(null);

    // Helpers for thumbnails and multi-option selection
    const renderThumb = async (state: Uint8Array, chars: string, FX: number, FY: number, FZ: number) => {
        // Create an offscreen renderer for thumbnail
        const palette = model?.renderer?.palette;
        const thumbR = FZ > 1 ? new IsometricRenderer() : new BitmapRenderer();
        try {
            thumbR.palette = palette;
            thumbR.setCharacters(chars);
            thumbR.update(FX, FY, FZ);
            thumbR.render(state);
            const url = (thumbR.canvas as HTMLCanvasElement).toDataURL("image/png");
            return url;
        } finally {
            try { thumbR.dispose(); } catch {}
        }
    };

    const showSeedOnMain = async (req: any, seed: number) => {
        setBusy(true);
        setStatus(`Rendering seed ${seed}...`);
        try {
            // Ensure model loaded
            if (!prog.instance || prog.instance.name !== req.model) {
                const newModel = Program.load(req.model);
                const ok = await newModel?.load();
                if (!ok) { setStatus(`Failed to load model ${req.model}`); setBusy(false); return; }
            }
            const out = await generateForSeed(req, seed);
            if (!out) { setStatus("Render failed"); return; }
            const [state, chars, FX, FY, FZ] = [out.state, out.chars, out.FX, out.FY, out.FZ];
            model.renderer.setCharacters(chars);
            model.renderer.update(FX, FY, FZ);
            model.renderer.render(state);
            setMeta(out.meta);
            setDetails(out.meta.details || {});
            setSelectedSeed(seed);
            setStatus(out.meta.accepted ? `Accepted seed ${seed}` : `Closest seed ${seed}`);
        } catch (e) {
            console.error(e);
            setStatus("Error");
        } finally {
            setBusy(false);
        }
    };

    const buildTop4 = async (req: any) => {
        setBusy(true);
        setStatus("Searching top 4 candidates...");
        try {
            const top = await searchTopSeeds(req, 4, (p) => {
                setStatus(`Scan ${p.tryIndex}/${p.maxTries} • seed ${p.seed}`);
            });
            const items: GalleryItem[] = [];
            for (const t of top) {
                const out = await generateForSeed(req, t.seed);
                if (!out) continue;
                const img = await renderThumb(out.state, out.chars, out.FX, out.FY, out.FZ);
                items.push({ seed: t.seed, img, score: t.score, accepted: t.accepted, details: out.meta.details || {} });
            }
            setGallery(items);
            // publish to right panel
            (window as any).__MJ_TOP4 = items;
            try {
                const w: any = window as any;
                w.__MJ_GENERATIONS = Array.isArray(w.__MJ_GENERATIONS) ? w.__MJ_GENERATIONS : [];
                const group = { id: `${req.model}_${Date.now()}`, time: Date.now(), model: req.model, req: JSON.parse(JSON.stringify(req)), items };
                w.__MJ_GENERATIONS.unshift(group);
                window.dispatchEvent(new CustomEvent('mj-generations-updated'));
            } catch {}
            window.dispatchEvent(new CustomEvent('mj-top4-updated'));
            if (items[0]) await showSeedOnMain(req, items[0].seed);
        } catch (e) {
            console.error(e);
            setStatus("Top-4 failed");
        } finally {
            setBusy(false);
        }
    };

    const buildVariations = async (mode: "slight" | "strong") => {
        if (!lastReq || selectedSeed === null) { setStatus("Select a base result first"); return; }
        setBusy(true);
        setStatus(mode === "slight" ? "Searching slight variations..." : "Searching strong variations...");
        try {
            const reqBase = JSON.parse(JSON.stringify(lastReq));
            const seeds: number[] = [];
            if (mode === "slight") {
                const offsets = [-3,-2,-1,1,2,3,4,-4];
                for (const d of offsets) seeds.push((selectedSeed + d) | 0);
                // jitter voteNoise slightly
                if (!reqBase.randomness) reqBase.randomness = {};
                const vn = typeof reqBase.randomness.voteNoise === 'number' ? reqBase.randomness.voteNoise : 0.05;
                reqBase.randomness.voteNoise = Math.max(0, Math.min(0.3, vn + 0.02));
            } else {
                // strong: 16 fresh seeds
                for (let i=0;i<16;i++) seeds.push(((Math.random()*0x7fffffff)|0));
                if (!reqBase.randomness) reqBase.randomness = {};
                reqBase.randomness.voteNoise = 0.12 + Math.random()*0.12;
            }
            // Score and choose best 4
            const scored: GalleryItem[] = [];
            for (const s of seeds) {
                const out = await generateForSeed(reqBase, s);
                if (!out) continue;
                const img = await renderThumb(out.state, out.chars, out.FX, out.FY, out.FZ);
                const sc = (out.meta.accepted ? 0 : 1000);
                scored.push({ seed: out.meta.seed, img, score: sc, accepted: out.meta.accepted, details: out.meta.details || {} });
            }
            scored.sort((a,b)=> a.score - b.score);
            const best = scored.slice(0,4);
            setGallery(best);
            if (best[0]) await showSeedOnMain(reqBase, best[0].seed);
        } catch (e) {
            console.error(e);
            setStatus("Variation search failed");
        } finally {
            setBusy(false);
        }
    };

    useEffect(() => {
        ReactTooltip.hide();
        ReactTooltip.rebuild();
    }, [model?.running, model?.paused, model?.renderType]);

    useEffect(() => {
        const cfg = getOpenAIConfig();
        setApiKey(cfg.key);
        setApiBase(cfg.base);
        setApiModel(cfg.model);
    }, []);

    return (
        <div id="center-column">
            <div id="controls">
                <h3 id="model-select">{model?.name}</h3>
                {model && (
                    <>
                        {" "}
                        <p>
                            size:{" "}
                            {model.MZ > 1
                                ? `${model.MX}x${model.MY}x${model.MZ}`
                                : `${model.MX}x${model.MY}`}
                            {"  "}
                            seed: {model.seed}
                        </p>
                        <div style={{ marginBottom: 8 }}>
                            <textarea
                                ref={promptRef as any}
                                style={{ width: "100%", minHeight: 140, resize: "vertical", boxSizing: "border-box", position: "relative", zIndex: 1 }}
                                placeholder="Describe what you want (e.g., Modern house 9x9x4 with 3 window panels on first floor)"
                            />
                        </div>
                        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 8 }}>
                                <button
                                    onClick={async () => {
                                        if (busy) return;
                                        setBusy(true);
                                        setStatus("Parsing prompt with OpenAI...");
                                        try {
                                            const text = promptRef.current?.value?.trim();
                                            if (!text) { setStatus("Enter a prompt"); setBusy(false); return; }
                                            const req = await promptToGenerationRequest(text);
                                            if (!req) { setStatus("OpenAI failed; check API key"); setBusy(false); return; }
                                            // stash original prompt for batches
                                            (req as any).__prompt = text;
                                            // Override randomness from UI controls if provided
                                            const seed = seedText.trim().length ? Number(seedText) : undefined;
                                            const voteNoise = voteNoiseText.trim().length ? Number(voteNoiseText) : undefined;
                                            const maxTries = maxTriesText.trim().length ? Number(maxTriesText) : undefined;
                                            req.randomness = {
                                                seed: isFinite(seed as number) ? (seed as number) : undefined,
                                                voteNoise: isFinite(voteNoise as number) ? (voteNoise as number) : undefined,
                                                maxTries: isFinite(maxTries as number) ? (maxTries as number) : undefined,
                                                concurrency: isFinite(Number(concurrencyText)) ? Math.max(1, Number(concurrencyText)) : undefined,
                                            };
                                            // Ensure the requested model is loaded so palette/renderers match
                                            if (!prog.instance || prog.instance.name !== req.model) {
                                                const newModel = Program.load(req.model);
                                                const ok = await newModel?.load();
                                                if (!ok) { setStatus(`Failed to load model ${req.model}`); setBusy(false); return; }
                                            }
                                            setLastReq(req);
                                            (window as any).__MJ_LASTREQ = req;
                                            window.dispatchEvent(new CustomEvent('mj-lastreq-updated'));
                                            setStatus(`Searching Top 4 for ${req.model}...`);
                                            await buildTop4(req);
                                        } catch (e) {
                                            console.error(e);
                                            setStatus("Error");
                                        } finally { setBusy(false); }
                                    }}
                                    disabled={busy}
                                    data-tip="Generate from prompt"
                                >
                                    <i className="fa-solid fa-wand-magic-sparkles"></i>
                                </button>
                                <button
                                    onClick={async () => {
                                        if (busy) return;
                                        if (!lastReq) { setStatus("Nothing to search yet"); return; }
                                        await buildTop4(lastReq);
                                    }}
                                    disabled={busy}
                                    data-tip="Find Top 4"
                                >
                                    <i className="fa-solid fa-grid-2"></i>
                                </button>
                                <button
                                    onClick={async () => {
                                        if (busy) return;
                                        if (!lastReq) { setStatus("Nothing to regenerate yet"); return; }
                                        setBusy(true);
                                        try {
                                            // clone last request
                                            const req = JSON.parse(JSON.stringify(lastReq));
                                            // If seed field is blank, force fresh seed by unsetting randomness.seed
                                            if (!seedText.trim().length) {
                                                if (!req.randomness) req.randomness = {};
                                                delete req.randomness.seed;
                                            }
                                            // Ensure model is loaded
                                            if (!prog.instance || prog.instance.name !== req.model) {
                                                const newModel = Program.load(req.model);
                                                const ok = await newModel?.load();
                                                if (!ok) { setStatus(`Failed to load model ${req.model}`); setBusy(false); return; }
                                            }
                                            setStatus(`Searching Top 4 for ${req.model}...`);
                                            await buildTop4(req);
                                        } catch (e) {
                                            console.error(e);
                                            setStatus("Error");
                                        } finally { setBusy(false); }
                                    }}
                                    disabled={busy}
                                    data-tip="Regenerate (fresh seed if Seed empty)"
                                >
                                    <i className="fa-solid fa-arrows-rotate"></i>
                                </button>
                                <button
                                    onClick={() => buildVariations("slight")}
                                    disabled={busy || selectedSeed === null}
                                    data-tip="Slight variations around selected"
                                >
                                    Slight Variations
                                </button>
                                <button
                                    onClick={() => buildVariations("strong")}
                                    disabled={busy || selectedSeed === null}
                                    data-tip="Strong variations around selected"
                                >
                                    Strong Variations
                                </button>
                                <span style={{ fontSize: 12, opacity: 0.8 }}>{status}</span>
                                <button
                                    onClick={() => {
                                        const canvas = model.renderer.canvas as HTMLCanvasElement;
                                        const url = canvas.toDataURL("image/png");
                                        const a = document.createElement("a");
                                        a.href = url;
                                        a.download = `${model?.name || "model"}_${meta?.seed || model.seed}.png`;
                                        a.click();
                                    }}
                                    data-tip="Download PNG"
                                >
                                    <i className="fa-solid fa-image"></i>
                                </button>
                        </div>
                        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr 1fr", gap: 8, alignItems: "center", marginBottom: 8 }}>
                            <input
                                type="text"
                                placeholder={`Seed (optional)`}
                                value={seedText}
                                onChange={(e) => setSeedText(e.target.value)}
                                data-tip="Fixed RNG seed (integer). Leave blank for auto."
                            />
                            <input
                                type="number"
                                step={0.01}
                                placeholder={`voteNoise (default ${DEFAULTS.randomness.voteNoise})`}
                                value={voteNoiseText}
                                onChange={(e) => setVoteNoiseText(e.target.value)}
                                data-tip="Tie-break noise for WFC (0..~0.3)."
                            />
                            <input
                                type="number"
                                min={1}
                                placeholder={`maxTries (default ${DEFAULTS.randomness.maxTries})`}
                                value={maxTriesText}
                                onChange={(e) => setMaxTriesText(e.target.value)}
                                data-tip="Acceptance attempts"
                            />
                            <input
                                type="number"
                                min={1}
                                max={Math.max(1, (navigator as any)?.hardwareConcurrency || 8)}
                                placeholder={`Concurrency (workers)`}
                                value={concurrencyText}
                                onChange={(e) => setConcurrencyText(e.target.value)}
                                data-tip="Parallel workers for acceptance"
                            />
                        </div>
                        <div style={{ display: "grid", gridTemplateColumns: "2fr 2fr 1fr auto", gap: 8, alignItems: "center", marginBottom: 8 }}>
                            <input
                                type="password"
                                placeholder="OpenAI API Key"
                                value={apiKey}
                                onChange={(e) => setApiKey(e.target.value)}
                                data-tip="MJ_OPENAI_API_KEY"
                            />
                            <input
                                type="text"
                                placeholder="API Base (optional)"
                                value={apiBase}
                                onChange={(e) => setApiBase(e.target.value)}
                                data-tip="MJ_OPENAI_API_BASE"
                            />
                            <input
                                type="text"
                                placeholder="Model"
                                value={apiModel}
                                onChange={(e) => setApiModel(e.target.value)}
                                data-tip="MJ_OPENAI_MODEL"
                            />
                            <button
                                onClick={() => {
                                    setOpenAIConfig({ key: apiKey, base: apiBase, model: apiModel });
                                    setStatus("Saved API settings to browser");
                                }}
                            >
                                Save API
                            </button>
                        </div>
                        {/* Results moved below the canvas */}
                        {model.loading ? (
                            <p>loading...</p>
                        ) : (
                            <div id="control-buttons">
                                {model.running ? (
                                    <button
                                        onClick={() => {
                                            model.paused
                                                ? model.resume()
                                                : model.pause();
                                        }}
                                        data-tip={
                                            model.paused ? "Resume" : "Pause"
                                        }
                                    >
                                        {model.paused ? (
                                            <i className="fa-solid fa-play"></i>
                                        ) : (
                                            <i className="fa-solid fa-pause"></i>
                                        )}
                                    </button>
                                ) : (
                                    <>
                                        <button
                                            onClick={() => model.start()}
                                            data-tip="Play"
                                        >
                                            <i className="fa-solid fa-play"></i>
                                        </button>
                                    </>
                                )}
                                <button
                                    onClick={() => model.step()}
                                    data-tip="Step"
                                >
                                    <i className="fa-solid fa-forward-step"></i>
                                </button>
                                <button
                                    onClick={() => model.randomize()}
                                    disabled={model.running}
                                    data-tip="Randomize Seed"
                                >
                                    <i className="fa-solid fa-dice"></i>
                                </button>
                                {model.output && (
                                    <button
                                        id="vox-download"
                                        onClick={() =>
                                            saveAs(
                                                new Blob([model.output.buffer]),
                                                model.output.name
                                            )
                                        }
                                        data-tip="Download Output (.vox)"
                                    >
                                        <i className="fa-solid fa-download"></i>
                                    </button>
                                )}
                                {rtx &&
                                    model.renderType !== "bitmap" &&
                                    model.MZ > 1 && (
                                        <button
                                            onClick={() =>
                                                model.toggleRender(
                                                    model.renderType === "voxel"
                                                        ? "isometric"
                                                        : "voxel"
                                                )
                                            }
                                            data-tip={
                                                model.renderType === "voxel"
                                                    ? "Isometric View"
                                                    : "3D View"
                                            }
                                        >
                                            {model.renderType === "voxel" ? (
                                                <i className="fa-solid fa-cubes"></i>
                                            ) : (
                                                <i className="fa-solid fa-video"></i>
                                            )}
                                        </button>
                                    )}
                                {debug && (
                                    <button
                                        id="debug"
                                        onClick={() => model.debug()}
                                    >
                                        <i
                                            className="fa-solid fa-bug"
                                            data-tip="Debug 😭"
                                        ></i>
                                    </button>
                                )}
                            </div>
                        )}
                    </>
                )}
            </div>
            <canvas id="model-canvas" />
            {model && (
                <div id="speed">
                    <label
                        style={{
                            left: `${((model.speed + 200) / 400) * 100}%`,
                        }}
                    >
                        {model.speed >= 0
                            ? `x${model.speed || 1}`
                            : `${-model.speed}ms`}
                    </label>
                    <input
                        id="speed-bar"
                        type="range"
                        min={-100}
                        max={100}
                        step={1}
                        value={model.speed}
                        onChange={(e) => (model.speed = e.target.valueAsNumber)}
                    />
                </div>
            )}
            {/* Center intentionally only shows controls + canvas + speed */}
        </div>
    );
});
