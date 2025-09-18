declare module "*.vert" {
    const src: string;
    export default src;
}

declare module "*.frag" {
    const src: string;
    export default src;
}

declare module "*.xml" {
    const src: string;
    export default src;
}

declare module "*.wasm" {
    const src: string;
    export default src;
}

// Provided by webpack DefinePlugin at build time; declare for TS
declare const process: {
    env: {
        MJ_OPENAI_API_KEY?: string;
        MJ_OPENAI_API_BASE?: string;
        MJ_OPENAI_MODEL?: string;
    };
};
