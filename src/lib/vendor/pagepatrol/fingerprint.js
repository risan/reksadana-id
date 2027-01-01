const FNV_OFFSET = 0xcbf29ce484222325n;
const FNV_PRIME = 0x100000001b3n;
const MASK_64 = 0xffffffffffffffffn;
const TOP_FRAMES = 5;
// Readable code rarely has lines this long, and even less so on its first line,
// which is where a small minified file has all its code.
const MINIFIED_COLUMN = 120;
const MINIFIED_FIRST_LINE_COLUMN = 40;
const MAX_MESSAGE = 1000;
// Reading a whole megabyte would stop the page for a moment.
const MAX_SCANNED = 16_384;
const encoder = new TextEncoder();
export function fnv1a64(text) {
    let hash = FNV_OFFSET;
    for (const byte of encoder.encode(text)) {
        hash ^= BigInt(byte);
        hash = (hash * FNV_PRIME) & MASK_64;
    }
    return hash.toString(16).padStart(16, "0");
}
function looksLikeBuildHash(token) {
    return /\d/.test(token) || (/[a-z]/.test(token) && /[A-Z]/.test(token));
}
// File name only: no path, query, hash, line or column, and no build hash
// (app.3f2a91c.js, chunk-4f9e2a7b.js, Vite's index-BxQ3k9aZ.js, Astro's
// dividend-setting.zgMZs48Q.js), so a redeploy does not split one issue into many.
export function cleanFileName(location) {
    const withoutPosition = location.replace(/:\d+(?::\d+)?$/, "");
    const withoutQuery = withoutPosition.replace(/[?#].*$/, "");
    const name = withoutQuery.split(/[/\\]/).pop() ?? "";
    // A hex hash must hold a digit, so vendor.cafebabe.js keeps its name. Vite
    // and Astro's 8-character base64url hashes often have no digit, so those
    // count when they hold a digit or mix upper and lower case.
    return name
        .replace(/[.-](?=[0-9a-f]*\d)[0-9a-f]{6,}(?=\.)/g, "")
        .replace(/[.-]([A-Za-z0-9_-]{8})(?=\.[mc]?js$)/, (match, token) => (looksLikeBuildHash(token) ? "" : match));
}
function frame(fn, location) {
    const [, line, column] = /:(\d+):(\d+)$/.exec(location) ?? [];
    return {
        fn,
        file: cleanFileName(location),
        minified: Number(column) > (line === "1" ? MINIFIED_FIRST_LINE_COLUMN : MINIFIED_COLUMN),
    };
}
function v8Frame(rest) {
    const open = rest.lastIndexOf(" (");
    if (rest.endsWith(")") && open !== -1) {
        return frame(rest.slice(0, open).replace(/^(?:async|new)\s+/, ""), rest.slice(open + 2, -1));
    }
    return frame("", rest);
}
export function parseStack(stack) {
    const lines = stack.split("\n");
    const v8Lines = lines.map((line) => /^\s*at\s+(.+)$/.exec(line)).filter((match) => match !== null);
    if (v8Lines.length > 0) {
        return v8Lines.map((match) => v8Frame(match[1].trim()));
    }
    const frames = [];
    for (const line of lines) {
        const at = line.indexOf("@");
        if (at === -1) {
            continue;
        }
        frames.push(frame(line.slice(0, at).trim(), line.slice(at + 1).trim()));
    }
    return frames;
}
export function normalizeMessage(message) {
    return message
        .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "<uuid>")
        .replace(/\b[0-9a-f]{8,}\b/gi, "<hex>")
        .replace(/\d+(?:\.\d+)?/g, "<n>");
}
// A minifier gives functions and classes new names of 1 to 3 characters in each
// build. A name after a dot can be such a function too: `HTMLButtonElement.r`.
// Only the name in `[as run]` is always a property, which keeps its name.
function stableName({ fn, file }) {
    // Built-in code: <anonymous>, [native code].
    if (/^[<[]/.test(file)) {
        return fn;
    }
    return fn.replace(/(\[as )?[A-Za-z_$][\w$]*/g, (name, property) => (property || name.length > 3 ? name : "_"));
}
// The message without the parts that differ between builds (minified variable
// names) or between users (quoted values, addresses, numbers). Property names
// stay: they are not minified and they tell errors apart. Variables are only
// replaced where JavaScript engines put them, so that `GET failed` stays.
export function messageShape(message) {
    const text = message
        .slice(0, MAX_MESSAGE)
        .replace(/\bhttps?:\/\/[^\s"'`)]+/gi, "<url>")
        .replace(/[^\s"'`<>@]+@[^\s"'`<>@]+/g, "<email>")
        .replace(/(reading |setting |property |evaluating |^|\W)((["'`])(?:\\.|(?!\3)[^\\])*\3)/g, (match, before, quoted) => {
        if (before === "evaluating ") {
            return before + quoted.slice(1, -1);
        }
        return before.length > 1 ? match : `${before}<text>`;
    })
        // No lookbehind here: older Safari versions cannot parse it.
        .replace(/(^|[^\w$.])[A-Za-z_$][\w$]{0,2}(?=[.([]| is (?:not|undefined|null)\b| cannot be )/g, "$1_")
        .replace(/(find variable: )[\w$]{1,3}$/, "$1_");
    return normalizeMessage(text);
}
// V8 repeats the message above the frames, and it can hold any text.
export function afterMessage(stack, message) {
    const header = `: ${message}\n`;
    const at = stack.indexOf(header);
    const start = at === -1 ? 0 : at + header.length;
    return stack.slice(start, start + MAX_SCANNED);
}
export function fingerprintOf(input) {
    if (input.fingerprint !== undefined) {
        const parts = Array.isArray(input.fingerprint) ? input.fingerprint : [input.fingerprint];
        return fnv1a64(`custom\n${parts.map(String).join("\n")}`);
    }
    const message = input.message.slice(0, MAX_SCANNED);
    const frames = parseStack(afterMessage(input.stack ?? "", input.message)).slice(0, TOP_FRAMES);
    if (frames.length > 0 && frames.some((frame) => frame.minified)) {
        // Without real names, unrelated errors in one bundle look the same, so the
        // message has to tell them apart. A class name as the type is minified too.
        const type = input.type.length > 3 ? input.type : "_";
        const lines = frames.map((frame) => `${stableName(frame)} ${frame.file}`);
        return fnv1a64(`${input.level}\n${type}\n${lines.join("\n")}\n${messageShape(message)}`);
    }
    if (frames.length > 0) {
        return fnv1a64(`${input.level}\n${input.type}\n${frames.map((frame) => `${frame.fn} ${frame.file}`).join("\n")}`);
    }
    return fnv1a64(`${input.level}\n${normalizeMessage(message)}`);
}
