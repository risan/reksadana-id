import type { Client } from "./index.js";
export declare function safeString(value: unknown): string;
export type NodeProcess = {
    on(event: string, listener: (...args: any[]) => void): unknown;
    off(event: string, listener: (...args: any[]) => void): unknown;
    listenerCount(event: string): number;
    rawListeners(event: string): ((...args: any[]) => void)[];
    exit(code: number): void;
    stderr: {
        write(text: string): unknown;
    };
};
export declare function installDefaultHooks(client: Client, captureNoise?: boolean): () => void;
export declare function installBrowserHooks(client: Client, win: Window, captureNoise?: boolean): () => void;
export declare function installNodeHooks(client: Client, proc: NodeProcess): () => void;
export declare function installConsoleCapture(client: Client, con: Console): () => void;
