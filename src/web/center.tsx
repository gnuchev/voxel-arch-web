import { saveAs } from "file-saver";
import { observer } from "mobx-react-lite";
import { useContext, useEffect, useRef, useState } from "react";
import ReactTooltip from "react-tooltip";
import { ProgramContext } from ".";
import { Program } from "./program";
import { DEFAULTS } from "./prompt";
import { VoxelPathTracer } from "../render";
import { promptToGenerationRequest, getOpenAIConfig, setOpenAIConfig } from "./openai";
import { generateFromPrompt } from "./generate";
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
                                            setStatus(`Generating ${req.model}...`);
                                            const out = await generateFromPrompt(req, (p) => {
                                                setStatus(`Try ${p.tryIndex}/${p.maxTries} • seed ${p.seed} • accepted=${p.accepted} • details=${JSON.stringify(p.details)}`);
                                            });
                                            if (!out) { setStatus("Generation failed"); setBusy(false); return; }

                                            const [state, chars, FX, FY, FZ] = [out.state, out.chars, out.FX, out.FY, out.FZ];
                                            // Render in current renderer
                                            model.renderer.setCharacters(chars);
                                            model.renderer.update(FX, FY, FZ);
                                            model.renderer.render(state);
                                            setMeta(out.meta);
                                            setDetails(out.meta.details || {});
                                            setStatus(out.meta.accepted ? `Accepted seed ${out.meta.seed}` : `Closest seed ${out.meta.seed}`);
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
                                            setStatus(`Regenerating ${req.model}...`);
                                            const out = await generateFromPrompt(req, (p) => {
                                                setStatus(`Try ${p.tryIndex}/${p.maxTries} • seed ${p.seed} • accepted=${p.accepted} • details=${JSON.stringify(p.details)}`);
                                            });
                                            if (!out) { setStatus("Generation failed"); setBusy(false); return; }
                                            const [state, chars, FX, FY, FZ] = [out.state, out.chars, out.FX, out.FY, out.FZ];
                                            model.renderer.setCharacters(chars);
                                            model.renderer.update(FX, FY, FZ);
                                            model.renderer.render(state);
                                            setMeta(out.meta);
                                            setDetails(out.meta.details || {});
                                            setStatus(out.meta.accepted ? `Accepted seed ${out.meta.seed}` : `Closest seed ${out.meta.seed}`);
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
            {meta && (
                <div id="result-panel" style={{ marginTop: 12, position: "relative", zIndex: 1 }}>
                    <div>
                        <strong>Result</strong>: {meta.accepted ? "Accepted" : "Closest"} (seed {meta.seed})
                    </div>
                    {details && Object.keys(details).length > 0 && (
                        <div style={{ marginTop: 4 }}>
                            <strong>Analyzers</strong>:
                            <ul style={{ margin: 0 }}>
                                {Object.entries(details).map(([k, v]) => (
                                    <li key={k}>{k}: {String(v)}</li>
                                ))}
                            </ul>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
});
