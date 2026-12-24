export declare const SDK_NAME = "ooops-js/0.2.0";
export type Level = "error" | "warning" | "info";
export type Options = {
    endpoint: string;
    key: string;
    release?: string;
    environment?: string;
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
    private readonly buffer;
    private readonly session;
    private readonly cleanups;
    private readonly timer;
    private blockedUntil;
    private failures;
    private sending;
    constructor(options: Options);
    addBreadcrumb(message: string, category?: string): void;
    captureException(error: unknown, opts?: CaptureOptions): void;
    captureMessage(message: string, level?: Level, opts?: CaptureOptions): void;
    /** Waits for a send in flight, then sends what is buffered. Never rejects. */
    flush(): Promise<void>;
    /** Page hide: one beacon of at most 60 KB, samples dropped first to fit. */
    flushOnHide(sendBeacon: (url: string, data: Blob) => boolean): void;
    private body;
    private age;
    close(): void;
    private add;
    private send;
    private split;
    private backOff;
    private restore;
}
export declare function init(options: Options): Client | null;
export declare function addBreadcrumb(message: string, category?: string): void;
export declare function captureException(error: unknown, opts?: CaptureOptions): void;
export declare function captureMessage(message: string, level?: Level, opts?: CaptureOptions): void;
export declare function flush(): Promise<void>;
