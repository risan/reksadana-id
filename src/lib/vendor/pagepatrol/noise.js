// What browsers report on a page although nothing in the app is wrong, or
// without any detail that could help to find it.
const EMPTY = /^(?:Uncaught )?Script error\.?$/;
const HARMLESS = /^(?:Uncaught )?(?:Error: )?ResizeObserver loop /;
// Safari hides the addresses of extensions behind webkit-masked-url.
const EXTENSION = /^(?:[a-z-]{1,40}-extension|extension|webkit-masked-url):\/\//;
// The places of code that belongs to nobody.
const BUILT_IN = /^(?:<anonymous>|native|\[native code\]|index \d+)?(?::\d+){0,2}$/;
const MAX_STACK = 16_384;
/**
 * For `ignore`: a file of the app that could not be loaded. That happens in a tab from before a
 * deploy, but also when a deploy is broken, so the client does not ignore it by itself.
 */
export const STALE_FILES = /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS|Loading (?:CSS )?chunk \S+ failed/i;
// Where the code of each frame is. No expression runs over a whole line, because
// a line can be long, and this happens on the page.
function places(message, stack) {
    // V8 repeats the message above the frames.
    const header = `: ${message}\n`;
    const at = stack.indexOf(header);
    const lines = (at === -1 ? stack : stack.slice(at + header.length)).split("\n").map((line) => line.trim());
    const v8 = lines.filter((line) => line.startsWith("at "));
    if (v8.length > 0) {
        return v8.map((line) => (line.endsWith(")") ? line.slice(line.lastIndexOf("(") + 1, -1) : line.slice(line.lastIndexOf(" ") + 1)));
    }
    return lines.filter((line) => line.includes("@")).map((line) => line.slice(line.indexOf("@") + 1));
}
/** Only for errors that nobody handled: what an app reports itself always counts. */
export function isNoise(message, stack, file = "") {
    if (EMPTY.test(message) || HARMLESS.test(message)) {
        return true;
    }
    // The part that nobody looked at could hold code of the app.
    if (stack.length > MAX_STACK) {
        return false;
    }
    const code = places(message, stack).filter((place) => !BUILT_IN.test(place));
    // An extension can wrap a function of the page, so one other frame is enough to keep it.
    return code.length > 0 ? code.every((place) => EXTENSION.test(place)) : EXTENSION.test(file);
}
/** Only what can be matched, or one wrong entry would ignore every error. */
export function usablePatterns(patterns) {
    if (!Array.isArray(patterns)) {
        return [];
    }
    return patterns.flatMap((pattern) => {
        if (pattern instanceof RegExp) {
            // A copy, because the app can change its own.
            return [new RegExp(pattern)];
        }
        return typeof pattern === "string" && pattern !== "" ? [pattern] : [];
    });
}
export function matchesAny(patterns, text) {
    // `search` always begins at the start of the text, also with the flag y.
    return patterns.some((pattern) => (typeof pattern === "string" ? text.includes(pattern) : text.search(pattern) !== -1));
}
