import { type CaptureOptions, type Level, type Options } from "./index.js";
/** The third argument of each handler, or `{ waitUntil }` from "cloudflare:workers". */
export type Context = {
    waitUntil(promise: Promise<unknown>): void;
};
export type WorkerOptions = Pick<Options, "endpoint" | "key" | "release" | "environment" | "skipEnvironments" | "redact" | "ignore">;
export type WorkerClient = {
    captureException(error: unknown, context: Context, opts?: CaptureOptions): void;
    captureMessage(message: string, context: Context, level?: Level, opts?: CaptureOptions): void;
    /** Reports that a scheduled job ended well. `every` is the number of minutes between two runs. */
    checkIn(name: string, every: number, context: Context): void;
    /** Reports the errors that the handlers throw, and throws them again. */
    watch<Handler extends object>(handler: Handler): Handler;
};
/** Never throws, and changes nothing about the answer of the Worker. */
export declare function workerClient(options: WorkerOptions): WorkerClient;
