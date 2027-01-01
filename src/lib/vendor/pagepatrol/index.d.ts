export { STALE_FILES } from "./noise.js";
export declare const SDK_NAME = "ooops-js/0.7.3";
export type Level = "error" | "warning" | "info";
export type Options = {
    endpoint: string;
    key: string;
    release?: string;
    environment?: string;
    /** `init` does nothing in these environments. Default: development, dev, local and test. */
    skipEnvironments?: string[];
    /** Milliseconds between flushes. Default 30,000. */
    flushInterval?: number;
    /** Capture unhandled errors and promise rejections. Default true. */
    captureUnhandled?: boolean;
    /** Turn console.error and console.warn into events. Default false. */
    captureConsole?: boolean;
    /** Collect a bounded trail of browser actions. Default true. */
    breadcrumbs?: boolean;
    /** Include screen and viewport dimensions. Default true. */
    captureDisplay?: boolean;
    /** Remove quoted text, links, paths, email addresses, numbers and object fields from errors and steps. Default false. */
    redact?: boolean;
    /** Send nothing for errors and messages with one of these texts, or that match one of these expressions. */
    ignore?: (string | RegExp)[];
    /** Also capture unhandled errors of browser extensions, and those that browsers report without any detail. Default false. */
    captureNoise?: boolean;
};
export type CaptureOptions = {
    level?: Level;
    fingerprint?: string | string[];
    tags?: Record<string, string>;
    extra?: Record<string, unknown>;
};
export declare class Client {
    private readonly url;
    private readonly base;
    private readonly trail;
    private readonly timeOrigin;
    private readonly startedAt;
    private readonly display;
    private readonly collect;
    private readonly redact;
    private readonly ignore;
    private readonly buffer;
    private readonly session;
    private sessionStart;
    private readonly onPage;
    private readonly cleanups;
    private readonly timer;
    private blockedUntil;
    private failures;
    private sending;
    constructor(options: Options);
    addBreadcrumb(message: string, category?: string): void;
    private addStep;
    captureException(error: unknown, opts?: CaptureOptions): void;
    /** What the app writes to its console. An error can stand anywhere among the other values. */
    captureConsole(values: unknown[], level: Level): void;
    captureMessage(message: string, level?: Level, opts?: CaptureOptions): void;
    /**
     * Reports that a scheduled job ended well. When the next report is late, PagePatrol sends an email.
     * `every` is the number of minutes between two runs. Never rejects.
     */
    checkIn(name: string, every: number): Promise<void>;
    private post;
    /** Waits for a send in flight, then sends what is buffered. Never rejects. */
    flush(): Promise<void>;
    /** Page hide: one beacon of at most 60 KB, samples dropped first to fit. */
    flushOnHide(sendBeacon: (url: string, data: Blob) => boolean): void;
    private body;
    private age;
    /** Sends what is buffered, and stops. */
    close(): void;
    private add;
    private countVisit;
    private send;
    private split;
    private backOff;
    private restore;
}
/** Whether these options send nothing. Says so in the console when the environment is the reason. */
export declare function isOff(options: Options): boolean;
export declare function init(options: Options): Client | null;
export declare function addBreadcrumb(message: string, category?: string): void;
export declare function captureException(error: unknown, opts?: CaptureOptions): void;
export declare function captureMessage(message: string, level?: Level, opts?: CaptureOptions): void;
export declare function checkIn(name: string, every: number): Promise<void>;
export declare function flush(): Promise<void>;
