const FNV_OFFSET = 0xcbf29ce484222325n;
const FNV_PRIME = 0x100000001b3n;
const MASK_64 = 0xffffffffffffffffn;
const TOP_FRAMES = 5;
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
function v8Frame(rest) {
    const open = rest.lastIndexOf(" (");
    if (rest.endsWith(")") && open !== -1) {
        return {
            fn: rest.slice(0, open).replace(/^(?:async|new)\s+/, ""),
            file: cleanFileName(rest.slice(open + 2, -1)),
        };
    }
    return { fn: "", file: cleanFileName(rest) };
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
        frames.push({ fn: line.slice(0, at).trim(), file: cleanFileName(line.slice(at + 1).trim()) });
    }
    return frames;
}
export function normalizeMessage(message) {
    return message
        .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "<uuid>")
        .replace(/\b[0-9a-f]{8,}\b/gi, "<hex>")
        .replace(/\d+(?:\.\d+)?/g, "<n>");
}
export function fingerprintOf(input) {
    if (input.fingerprint !== undefined) {
        const parts = Array.isArray(input.fingerprint) ? input.fingerprint : [input.fingerprint];
        return fnv1a64(`custom\n${parts.map(String).join("\n")}`);
    }
    const frames = parseStack(input.stack ?? "").slice(0, TOP_FRAMES);
    if (frames.length > 0) {
        return fnv1a64(`${input.level}\n${input.type}\n${frames.map((frame) => `${frame.fn} ${frame.file}`).join("\n")}`);
    }
    return fnv1a64(`${input.level}\n${normalizeMessage(input.message)}`);
}
