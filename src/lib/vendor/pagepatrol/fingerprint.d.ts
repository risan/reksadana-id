export type Frame = {
    fn: string;
    file: string;
    minified: boolean;
};
export declare function fnv1a64(text: string): string;
export declare function cleanFileName(location: string): string;
export declare function parseStack(stack: string): Frame[];
export declare function normalizeMessage(message: string): string;
export declare function messageShape(message: string): string;
export declare function afterMessage(stack: string, message: string): string;
export type FingerprintInput = {
    level: string;
    type: string;
    message: string;
    stack?: string;
    fingerprint?: string | string[];
};
export declare function fingerprintOf(input: FingerprintInput): string;
