import { observer } from "mobx-react-lite";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import ReactTooltip from "react-tooltip";
import { ProgramContext } from ".";
import { Field } from "../field";

import { Helper } from "../helpers/helper";
import { ConvolutionRule, RuleNode } from "../mj-nodes";
import { Observation } from "../observation";
import { Program } from "./program";
import { generateForSeed, searchTopSeeds } from "./generate";
import { IsometricRenderer, BitmapRenderer } from "../render";
import { Rule } from "../rule";
import {
    ConvChainState,
    ConvolutionState,
    MapState,
    NodeState,
    PathState,
    RuleState,
} from "./state";

// Replaced Palette with Generations panel

type GenItem = { seed:number; img:string; accepted:boolean; score:number; details:Record<string, number> };
type Generation = { id:string; time:number; model:string; req:any; items:GenItem[] };

const Top4Gallery = observer(() => {
    const prog = useContext(ProgramContext);
    const [groups, setGroups] = useState<Generation[]>([]);
    const [items, setItems] = useState<GenItem[]>([]); // fallback current top4 if groups empty
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        const updateTop4 = () => {
            const arr = (window as any).__MJ_TOP4 as GenItem[] | undefined;
            if (Array.isArray(arr)) setItems(arr);
        };
        const updateGenerations = () => {
            const gens = (window as any).__MJ_GENERATIONS as Generation[] | undefined;
            if (Array.isArray(gens)) setGroups([...gens]);
        };
        updateTop4();
        updateGenerations();
        window.addEventListener('mj-top4-updated', updateTop4);
        window.addEventListener('mj-generations-updated', updateGenerations);
        return () => {
            window.removeEventListener('mj-top4-updated', updateTop4);
            window.removeEventListener('mj-generations-updated', updateGenerations);
        };
    }, []);


    const showSeedFor = async (reqUse: any, item: GenItem) => {
        const req = reqUse || (window as any).__MJ_LASTREQ;
        if (!req) return;
        setBusy(true);
        try {
            if (!prog.instance || prog.instance.name !== req.model) {
                const newModel = Program.load(req.model);
                const ok = await newModel?.load();
                if (!ok) return;
            }
            const out = await generateForSeed(req, item.seed);
            if (!out) return;
            const model = prog.instance;
            const [state, chars, FX, FY, FZ] = [out.state, out.chars, out.FX, out.FY, out.FZ];
            model.renderer.setCharacters(chars);
            model.renderer.update(FX, FY, FZ);
            model.renderer.render(state);
        } finally {
            setBusy(false);
        }
    };

    return (
        <div id="top4-container">
            <h4>Generations</h4>
            {groups.length > 0 ? (
                <div style={{ display:'flex', flexDirection:'column', gap: 12, marginTop: 8 }}>
                    {groups.map((b) => (
                        <div key={b.id} style={{ border:'1px solid #444', borderRadius:6, padding:8 }}>
                            <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center' }}>
                                <div style={{ fontWeight: 600 }}>{b.model}</div>
                                <small style={{ opacity:0.7 }}>{new Date(b.time).toLocaleString()}</small>
                            </div>
                            <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:8, marginTop:8 }}>
                                {b.items.map((g) => (
                                    <div key={g.seed} style={{ border:'1px solid #ddd', borderRadius:6, overflow:'hidden', cursor: busy ? 'wait':'pointer' }} onClick={() => !busy && showSeedFor(b.req, g)}>
                                        <img src={g.img} style={{ width:'100%', display:'block' }} />
                                        <div style={{ padding:6, fontSize:12 }}>
                                            <div><strong>Seed</strong>: {g.seed}</div>
                                            <div><strong>Accepted</strong>: {String(g.accepted)}</div>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    ))}
                </div>
            ) : (
                items.length > 0 ? (
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop:8 }}>
                        {items.map((g) => (
                            <div key={g.seed} style={{ border: '1px solid #ddd', borderRadius: 6, overflow: 'hidden', cursor: busy ? 'wait' : 'pointer' }}
                                onClick={() => !busy && showSeedFor((window as any).__MJ_LASTREQ, g)}>
                                <img src={g.img} style={{ width: '100%', display: 'block' }} />
                                <div style={{ padding: 6, fontSize: 12 }}>
                                    <div><strong>Seed</strong>: {g.seed}</div>
                                    <div><strong>Accepted</strong>: {String(g.accepted)}</div>
                                </div>
                            </div>
                        ))}
                    </div>
                ) : (
                    <div style={{ opacity: 0.6, paddingTop: 8 }}>No generations yet. Generate to populate.</div>
                )
            )}
        </div>
    );
});

// Batches: group of Top-4 results per generation
const BatchesPanel = observer(() => {
    const prog = useContext(ProgramContext);
    const [batches, setBatches] = useState<Array<{ id:string; time:number; model:string; req:any; items:Array<{ seed:number; img:string; score:number; accepted:boolean; details:Record<string, number> }> }>>([]);
    const [busy, setBusy] = useState(false);
    const [expanded, setExpanded] = useState<Record<string, boolean>>({});

    useEffect(() => {
        const pull = () => {
            const arr = (window as any).__MJ_BATCHES as typeof batches | undefined;
            if (Array.isArray(arr)) setBatches([...arr]);
        };
        pull();
        const onEvt = () => pull();
        window.addEventListener('mj-batches-updated', onEvt);
        return () => window.removeEventListener('mj-batches-updated', onEvt);
    }, []);

    const open = async (entry: { req:any; seed:number; img?:string }) => {
        const req = entry?.req;
        if (!req) return;
        setBusy(true);
        try {
            if (!prog.instance || prog.instance.name !== req.model) {
                const newModel = Program.load(req.model);
                const ok = await newModel?.load();
                if (!ok) return;
            }
            const out = await generateForSeed(req, entry.seed);
            if (!out) return;
            const model = prog.instance;
            const [state, chars, FX, FY, FZ] = [out.state, out.chars, out.FX, out.FY, out.FZ];
            model.renderer.setCharacters(chars);
            model.renderer.update(FX, FY, FZ);
            model.renderer.render(state);
            // no history in the simplified UI
        } finally {
            setBusy(false);
        }
    };

    const toggle = (id: string) => setExpanded((m) => ({ ...m, [id]: !m[id] }));

    return (
        <div id="batches-container" style={{ padding: '10px 20px' }}>
            <h4 style={{ marginTop: 0 }}>Generations</h4>
            {batches.length === 0 && (
                <div style={{ opacity: 0.6 }}>No generations yet. Generate to populate.</div>
            )}
            <div style={{ display:'flex', flexDirection:'column', gap: 12 }}>
                {batches.map((b) => (
                    <div key={b.id} style={{ border:'1px solid #444', borderRadius: 6, padding: 8 }}>
                        <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', gap: 8 }}>
                            <div style={{ overflow:'hidden', textOverflow:'ellipsis' }}>
                                <div style={{ fontWeight: 600 }}>{b.model}</div>
                                {b.req?.__prompt && (
                                    <div style={{ opacity:0.8, fontSize:12, whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }} title={b.req.__prompt}>
                                        {b.req.__prompt}
                                    </div>
                                )}
                                <div style={{ opacity:0.6, fontSize:12 }}>{new Date(b.time).toLocaleString()}</div>
                            </div>
                            <button onClick={() => toggle(b.id)} data-tip="Toggle details">{expanded[b.id] ? 'Hide' : 'Details'}</button>
                        </div>
                        {expanded[b.id] && (
                            <div style={{ fontSize:12, opacity:0.9, marginTop:6 }}>
                                <div><strong>Constraints</strong>: {b.req?.constraints ? JSON.stringify(b.req.constraints) : '—'}</div>
                            </div>
                        )}
                        <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:8, marginTop:8 }}>
                            {b.items.map((it, idx) => (
                                <div key={it.seed} style={{ border:'1px solid #333', borderRadius:6, overflow:'hidden', cursor: busy ? 'wait':'pointer' }}
                                     onClick={() => !busy && open({ req: b.req, seed: it.seed })}>
                                    <img src={it.img} style={{ width:'100%', display:'block' }} />
                                    <div style={{ padding:6, fontSize:12 }}>
                                        <div><strong>Seed</strong>: {it.seed}</div>
                                        <div>Accepted: {String(it.accepted)}</div>
                                        {expanded[b.id] && it.details && (
                                            <div style={{ marginTop:4 }}>
                                                <div style={{ fontWeight:600 }}>Analyzers</div>
                                                <ul style={{ margin:0, paddingLeft:16 }}>
                                                    {Object.entries(it.details).map(([k,v]) => (
                                                        <li key={k}>{k}: {String(v)}</li>
                                                    ))}
                                                </ul>
                                            </div>
                                        )}
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                ))}
            </div>
        </div>
    );
});

// Generation history gallery (like Midjourney)
const HistoryGallery = observer(() => {
    const prog = useContext(ProgramContext);
    const [items, setItems] = useState<Array<{ seed:number; img:string; accepted:boolean; score:number; details:Record<string, number>; model:string; time:number; req:any }>>([]);
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        const pull = () => {
            const hist = (window as any).__MJ_HISTORY as typeof items | undefined;
            if (Array.isArray(hist)) setItems([...hist]);
        };
        pull();
        const onEvt = () => pull();
        window.addEventListener('mj-history-updated', onEvt);
        return () => window.removeEventListener('mj-history-updated', onEvt);
    }, []);

    const open = async (entry: any) => {
        const req = entry?.req;
        if (!req) return;
        setBusy(true);
        try {
            if (!prog.instance || prog.instance.name !== req.model) {
                const newModel = Program.load(req.model);
                const ok = await newModel?.load();
                if (!ok) return;
            }
            const out = await generateForSeed(req, entry.seed);
            if (!out) return;
            const model = prog.instance;
            const [state, chars, FX, FY, FZ] = [out.state, out.chars, out.FX, out.FY, out.FZ];
            model.renderer.setCharacters(chars);
            model.renderer.update(FX, FY, FZ);
            model.renderer.render(state);
        } finally {
            setBusy(false);
        }
    };

    return (
        <div id="history-container">
            <header>
                <h4 style={{ margin: 0 }}>History</h4>
                <small style={{ opacity: 0.7 }}>{items.length} items</small>
            </header>
            {items.length === 0 ? (
                <div style={{ opacity: 0.6, paddingTop: 8 }}>No history yet. Generate something to see it here.</div>
            ) : (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 8 }}>
                    {items.map((g, idx) => (
                        <div key={`${g.model}-${g.seed}-${idx}`} style={{ border: '1px solid #ddd', borderRadius: 6, overflow: 'hidden', cursor: busy ? 'wait' : 'pointer' }}
                             onClick={() => !busy && open(g)}>
                            <img src={g.img} style={{ width: '100%', display: 'block' }} />
                            <div style={{ padding: 6, fontSize: 12 }}>
                                <div><strong>{g.model}</strong></div>
                                <div>Seed: {g.seed}</div>
                                <div>Accepted: {String(g.accepted)}</div>
                            </div>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
});

export const RightPanel = observer(() => {
    const model = useContext(ProgramContext).instance;

    return (
        <div id="right-column">
            {model && (
                <>
                    <Top4Gallery />
                </>
            )}
        </div>
    );
});

const Cell = observer(({ value }: { value: number }) => {
    const colors = useContext(ProgramContext).instance.renderer.colorHex;
    return (
        <td
            data-transparent={value === 0xff}
            style={{
                backgroundColor: colors[value],
            }}
        ></td>
    );
});

const UnionCell = observer(
    ({ value, wildcard }: { value: number; wildcard: number }) => {
        const colors = useContext(ProgramContext).instance.renderer.colorHex;

        const transparent = value === wildcard;
        const pot = !(value & (value - 1));
        let background: string;

        if (pot) {
            background = colors[Math.log2(value)];
        } else if (!transparent) {
            const arr: string[] = [];
            for (let i = 1, j = 0; i < wildcard; i <<= 1, j++) {
                if (value & i) arr.push(colors[j]);
            }
            background = `linear-gradient(135deg, ${arr
                .map(
                    (col, i) =>
                        `${col} ${(100 / arr.length) * i}%, ${col} ${
                            (100 / arr.length) * (i + 1)
                        }%`
                )
                .join(", ")})`;
        }

        return (
            <td
                data-transparent={transparent}
                style={{
                    background,
                }}
            ></td>
        );
    }
);

const RuleViz = observer(
    ({
        rule,
        active,
        children,
    }: {
        rule: Rule;
        active: boolean;
        children?: React.ReactNode;
    }) => {
        const [IMX, IMY, IMZ, OMX, OMY, OMZ] = rule.IO_DIM;

        const iGrid = useMemo(
            () =>
                Array.from({ length: IMZ }, (_, z) => (
                    <table
                        key={z}
                        style={{
                            top: `${z * 5}px`,
                            left: `${z * 5}px`,
                            zIndex: IMZ - z,
                            opacity: z ? (IMZ - z) / IMZ / 2 + 0.25 : 1,
                        }}
                    >
                        <tbody>
                            {Array.from({ length: IMY }, (_, y) => (
                                <tr key={y}>
                                    {Array.from({ length: IMX }, (_, x) => (
                                        <UnionCell
                                            key={x}
                                            wildcard={rule.wildcard}
                                            value={
                                                rule.input[
                                                    x + y * IMX + z * IMX * IMY
                                                ]
                                            }
                                        />
                                    ))}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                )),
            [IMX, IMY, IMZ]
        );

        const oGrid = useMemo(
            () =>
                Array.from({ length: OMZ }, (_, z) => (
                    <table
                        key={z}
                        style={{
                            top: `${z * 5}px`,
                            left: `${z * 5}px`,
                            zIndex: OMZ - z,
                            opacity: z ? (OMZ - z) / OMZ / 2 + 0.25 : 1,
                        }}
                    >
                        <tbody>
                            {Array.from({ length: OMY }, (_, y) => (
                                <tr key={y}>
                                    {Array.from({ length: OMX }, (_, x) => (
                                        <Cell
                                            key={x}
                                            value={
                                                rule.output[
                                                    x + y * OMX + z * OMX * OMY
                                                ]
                                            }
                                        />
                                    ))}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                )),
            [OMX, OMY, OMZ]
        );

        const shrink = IMX > 5 || IMY > 5 || OMX > 5 || OMY > 5;

        return (
            <div className="rule" data-size={shrink ? "small" : "normal"}>
                <div
                    className="grid"
                    style={{
                        width: `calc((var(--size) + 1px) * ${IMX} + ${
                            IMZ * 5
                        }px)`,
                        height: `calc((var(--size) + 1px) * ${IMY} + ${
                            IMZ * 5
                        }px)`,
                    }}
                >
                    {iGrid}
                </div>
                <i data-active={active} className="fa-solid fa-arrow-right"></i>
                <div
                    className="grid"
                    style={{
                        width: `calc((var(--size) + 1px) * ${OMX} + ${
                            OMZ * 5
                        }px)`,
                        height: `calc((var(--size) + 1px) * ${OMY} + ${
                            OMZ * 5
                        }px)`,
                    }}
                >
                    {oGrid}
                </div>
                {children}
            </div>
        );
    }
);

const FieldViz = ({ field, c }: { c: number; field: Field }) => (
    <div className="field">
        <label>field</label>
        <table>
            <tbody>
                <tr>
                    <Cell value={c} />
                </tr>
            </tbody>
        </table>
        <label>{field.inversed ? "from" : "to"}</label>
        <table>
            <tbody>
                <tr>
                    {Helper.nonZeroPositions(field.zero).map((v, i) => (
                        <Cell key={i} value={v} />
                    ))}
                </tr>
            </tbody>
        </table>
        <label>on</label>
        <table>
            <tbody>
                <tr>
                    {Helper.nonZeroPositions(field.substrate).map((v, i) => (
                        <Cell key={i} value={v} />
                    ))}
                </tr>
            </tbody>
        </table>
        <label>Recompute: {String(field.recompute)}</label>
        <label>Essential: {String(field.essential)}</label>
    </div>
);

const ObserveViz = ({ c, obs }: { c: number; obs: Observation }) => (
    <div className="field">
        <label>observe</label>
        <table>
            <tbody>
                <tr>
                    <Cell value={c} />
                </tr>
            </tbody>
        </table>
        <label>from</label>
        <table>
            <tbody>
                <tr>
                    <Cell value={obs.from} />
                </tr>
            </tbody>
        </table>
        <label>to</label>
        <table>
            <tbody>
                <tr>
                    <UnionCell value={obs.to} wildcard={(1 << 30) - 1} />
                </tr>
            </tbody>
        </table>
    </div>
);

const RuleNodeViz = observer(
    ({ state }: { state: RuleState<RuleNode> | MapState }) => {
        return (
            <>
                <div className="rule-list">
                    {state.node.rules.map(
                        (r, index) =>
                            r.original && (
                                <RuleViz
                                    active={
                                        state instanceof RuleState
                                            ? Boolean(
                                                  state.lastMatchedRuleIndices &
                                                      (1 << index)
                                              )
                                            : true
                                    }
                                    key={index}
                                    rule={r}
                                >
                                    {r.p < 1 && (
                                        <label>p = {r.p.toFixed(4)}</label>
                                    )}
                                    {!index && state instanceof RuleState && (
                                        <>
                                            {state.steps > 0 && (
                                                <label>
                                                    {state.counter}/
                                                    {state.steps}
                                                </label>
                                            )}
                                            {state.temperature > 0 && (
                                                <label>
                                                    temperature:{" "}
                                                    {state.temperature}
                                                </label>
                                            )}
                                            {!isNaN(state.searchedState) && (
                                                <label>
                                                    Searched{" "}
                                                    {state.searchedState > 0
                                                        ? state.searchedState.toLocaleString()
                                                        : "loading"}{" "}
                                                    states
                                                </label>
                                            )}
                                        </>
                                    )}
                                </RuleViz>
                            )
                    )}
                </div>
                {state instanceof RuleState && state.node.fields && (
                    <div className="field-list">
                        {state.node.fields.map(
                            (field, i) =>
                                field && (
                                    <FieldViz key={i} c={i} field={field} />
                                )
                        )}
                    </div>
                )}
                {state instanceof RuleState && state.node.observations && (
                    <div className="field-list">
                        {state.node.observations.map(
                            (obs, i) =>
                                obs && <ObserveViz key={i} c={i} obs={obs} />
                        )}
                    </div>
                )}
            </>
        );
    }
);

const ConvChainViz = observer(({ state }: { state: ConvChainState }) => {
    const { SMX, SMY, c0, c1, sample } = state;

    const grid = useMemo(
        () =>
            Array.from({ length: SMY }, (_, y) => (
                <tr key={y}>
                    {Array.from({ length: SMX }, (_, x) => (
                        <Cell key={x} value={sample[x + y * SMX] ? c1 : c0} />
                    ))}
                </tr>
            )),
        [SMX, SMY]
    );

    const shrink = SMX > 5 || SMY > 5;

    return (
        <table
            className="convchain-sample"
            data-size={shrink ? "small" : "normal"}
        >
            <tbody>{grid}</tbody>
        </table>
    );
});

const PathViz = observer(({ state }: { state: PathState }) => {
    return (
        <div className="path-state">
            <div>
                <label>from</label>
                <table>
                    <tbody>
                        <tr>
                            {state.from.map((v, i) => (
                                <Cell key={i} value={v} />
                            ))}
                        </tr>
                    </tbody>
                </table>
            </div>
            <div>
                <label>to</label>
                <table>
                    <tbody>
                        <tr>
                            {state.to.map((v, i) => (
                                <Cell key={i} value={v} />
                            ))}
                        </tr>
                    </tbody>
                </table>
            </div>
            <div>
                <label>on</label>
                <table>
                    <tbody>
                        <tr>
                            {state.on.map((v, i) => (
                                <Cell key={i} value={v} />
                            ))}
                        </tr>
                    </tbody>
                </table>
            </div>
            <div>
                <label>colored</label>
                <table>
                    <tbody>
                        <tr>
                            <Cell value={state.colored} />
                        </tr>
                    </tbody>
                </table>
            </div>
        </div>
    );
});

const ConvoRuleViz = observer(({ rule }: { rule: ConvolutionRule }) => (
    <div className="convo-rule">
        <table data-size={"normal"}>
            <tbody>
                <tr>
                    <Cell value={rule.input} />
                </tr>
            </tbody>
        </table>
        <i className="fa-solid fa-arrow-right"></i>
        <table data-size={"normal"}>
            <tbody>
                <tr>
                    <Cell value={rule.output} />
                </tr>
            </tbody>
        </table>
        {rule.values && (
            <>
                <label>values:</label>
                <table data-size={"normal"}>
                    <tbody>
                        <tr>
                            {[...rule.values].map((v, i) => (
                                <Cell key={i} value={v} />
                            ))}
                        </tr>
                    </tbody>
                </table>
            </>
        )}
        {rule.sums && (
            <label>
                sums:{" "}
                {rule.sums.reduceRight(
                    (pre, c, i) => (c ? (pre ? `${i},${pre}` : i) : pre),
                    ""
                )}
            </label>
        )}
        {rule.p < 1 && <label>p = {rule.p}</label>}
    </div>
));

const ConvolutionViz = observer(({ state }: { state: ConvolutionState }) => (
    <>
        {state.steps > 0 && (
            <div style={{ marginLeft: "20px" }}>
                <label>
                    {state.counter}/{state.steps}
                </label>
            </div>
        )}
        <div className="convo-rule-list">
            {state.node.rules.map((r, key) => (
                <ConvoRuleViz key={key} rule={r} />
            ))}
        </div>
    </>
));

const NodeStateViz = observer(({ state }: { state: NodeState }) => {
    return state instanceof RuleState || state instanceof MapState ? (
        <RuleNodeViz state={state} />
    ) : state instanceof ConvChainState ? (
        <ConvChainViz state={state} />
    ) : state instanceof PathState ? (
        <PathViz state={state} />
    ) : state instanceof ConvolutionState ? (
        <ConvolutionViz state={state} />
    ) : (
        <></>
    );
});

const StateTree = observer(() => {
    const model = useContext(ProgramContext).instance;

    const [autoscroll, setAutoscroll] = useState(true);
    const ref = useRef<HTMLDivElement>();

    const [xml, setXML] = useState(false);
    const editRef = useRef<HTMLDivElement>();

    useEffect(() => {
        ReactTooltip.hide();
        ReactTooltip.rebuild();

        if (!xml || !model || !editRef.current) return;

        editRef.current.appendChild(Program.editor.container);
        Program.editor.resize(true);
    }, [model.nodes.length, xml]);

    useEffect(() => {
        const list = xml ? editRef.current : ref.current;
        if (!list) return;

        let elem: HTMLDivElement;

        if (xml) {
            const node = model.nodes[model.curr_node_index];
            Program.editor.clearSelection();

            if (node) {
                const source = node.state.node.source;
                // index starts at 1 really @xmldom
                Program.editor.moveCursorTo(
                    source.lineNumber - 1,
                    source.columnNumber - 1
                );

                const lines =
                    Program.editor.container.querySelectorAll(
                        "div.ace_line_group"
                    );
                elem = lines[source.lineNumber] as HTMLDivElement;
            }
        } else {
            elem = list.children[model.curr_node_index] as HTMLDivElement;
        }

        if (!elem) return;

        if (autoscroll) {
            list.scrollTo({
                top: elem.offsetTop - 50,
                behavior:
                    Math.abs(list.scrollTop - elem.offsetTop) > 800 ||
                    model.paused
                        ? "auto"
                        : "smooth",
            });
        }
    }, [model.curr_node_index, autoscroll, model.paused, xml]);

    return (
        !!model.nodes.length && (
            <>
                <h4>
                    <label data-selected={!xml} onClick={() => setXML(false)}>
                        Visualized
                    </label>
                    <label> / </label>
                    <label data-selected={xml} onClick={() => setXML(true)}>
                        XML
                    </label>
                    <span style={{ float: "right", marginRight: "20px" }}>
                        auto scroll{" "}
                        <input
                            type="checkbox"
                            defaultChecked={autoscroll}
                            onChange={(e) => setAutoscroll(e.target.checked)}
                        />
                    </span>
                </h4>
                <div
                    ref={editRef}
                    style={{
                        width: "100%",
                        height: "100%",
                        maxHeight: "100%",
                        overflowX: "hidden",
                        overflowY: "scroll",
                        display: xml ? "block" : "none",
                    }}
                ></div>
                <div
                    id="state-viz"
                    ref={ref}
                    style={{ display: xml ? "none" : "block" }}
                >
                    {model.nodes.map(
                        ({ state, depth, index, breakpoint }, i) => (
                            <div
                                key={i}
                                style={{
                                    marginLeft: `${depth * 2}em`,
                                }}
                                className="node-state"
                                data-level-index={index}
                                data-highlight={state.isCurrent}
                                data-breakpoint={breakpoint}
                            >
                                <pre
                                    className="breakpoint"
                                    onClick={() => model.toggleBreakpoint(i)}
                                />
                                <label>
                                    <span
                                        onClick={() =>
                                            model.toggleBreakpoint(i)
                                        }
                                    >
                                        {state.name}
                                    </span>
                                    {state.node.comment && (
                                        <i
                                            className="fa-solid fa-comment-dots"
                                            data-tip={state.node.comment}
                                        ></i>
                                    )}
                                </label>
                                <NodeStateViz state={state} />
                            </div>
                        )
                    )}
                </div>
            </>
        )
    );
});
