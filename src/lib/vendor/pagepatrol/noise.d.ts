/**
 * For `ignore`: a file of the app that could not be loaded. That happens in a tab from before a
 * deploy, but also when a deploy is broken, so the client does not ignore it by itself.
 */
export declare const STALE_FILES: RegExp;
/** Only for errors that nobody handled: what an app reports itself always counts. */
export declare function isNoise(message: string, stack: string, file?: string): boolean;
/** Only what can be matched, or one wrong entry would ignore every error. */
export declare function usablePatterns(patterns: unknown): (string | RegExp)[];
export declare function matchesAny(patterns: (string | RegExp)[], text: string): boolean;
