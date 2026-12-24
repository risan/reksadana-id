import { displayContext, observeBrowser } from "./breadcrumbs.js";
import { fingerprintOf } from "./fingerprint.js";
import { installConsoleCapture, installDefaultHooks, safeString } from "./platform.js";
export const SDK_NAME = "ooops-js/0.2.0";
const DEFAULT_FLUSH_MS = 30_000;
const MAX_BUFFER_ISSUES = 100;
const MAX_SESSION_ISSUES = 200;
// The server rejects bodies over 64 KB; stay well under it.
const MAX_BODY_BYTES = 60_000;
const MAX_ITEMS_PER_BODY = 50;
// The server drops a sample whose JSON is over 8 KB, so the whole sample
// (stack included) must fit.
const MAX_SAMPLE_BYTES = 8192;
const MAX_CONTEXT_BYTES = 4096;
const MAX_MESSAGE = 1000;
const MAX_TYPE = 200;
const MAX_COUNT = 1_000_000;
const MAX_CAUSES = 5;
const MAX_CAUSE_MESSAGE = 300;
const MAX_CAUSE_FRAMES = 8;
const MAX_CAUSE_FIELDS = 10;
// The MCP server maps no stack with a line over 1,024 characters.
const MAX_LINE = 1000;
const MAX_STACK_SCAN = 16_384;
const BACKOFF_START_MS = 5000;
const BACKOFF_MAX_MS = 300_000;
const DEFAULT_RETRY_AFTER_S = 60;
const SEND_TIMEOUT_MS = 10_000;
const LEVELS = new Set(["error", "warning", "info"]);
const encoder = new TextEncoder();
function byteLength(text) {
    return encoder.encode(text).byteLength;
}
function read(value, key) {
    try {
        return value[key];
    }
    catch {
        return undefined;
    }
}
function describeError(error, describe = safeString) {
    if (typeof error !== "object" || error === null) {
        return { type: "Error", message: describe(error) };
    }
    const name = read(error, "name");
    const message = read(error, "message");
    const stack = read(error, "stack");
    return {
        type: typeof name === "string" && name !== "" ? name : "Error",
        message: typeof message === "string" ? message : describe(error),
        stack: typeof stack === "string" ? stack : undefined,
    };
}
// The simple fields of an object. Not JSON, because a cause can be any object of
// the app, and a big one would block the page.
function describeFields(value) {
    if (typeof value !== "object" || value === null) {
        return safeString(value);
    }
    const fields = [];
    for (const key of Object.keys(value).slice(0, MAX_CAUSE_FIELDS)) {
        const field = read(value, key);
        if (["string", "number", "boolean"].includes(typeof field)) {
            fields.push(`${key}: ${String(field).slice(0, MAX_CAUSE_MESSAGE)}`);
        }
    }
    return fields.join(", ") || "[object]";
}
// One line for the error and one for each frame, all short enough for the
// source map lookup.
function traceLines({ type, message, stack = "" }) {
    const title = `${type.slice(0, MAX_TYPE)}: ${message.slice(0, MAX_CAUSE_MESSAGE)}`.replace(/\s+/g, " ").trim();
    // V8 repeats the message above the frames, and it can hold any text.
    const header = `: ${message}\n`;
    const at = stack.indexOf(header);
    const start = at === -1 ? 0 : at + header.length;
    const lines = stack.slice(start, start + MAX_STACK_SCAN).split("\n").filter((line) => line.length <= MAX_LINE && !/\s{64}/.test(line));
    const v8 = lines.filter((line) => /^\s*at\s/.test(line));
    return [title, ...(v8.length > 0 ? v8 : lines.filter((line) => /@|:\d+:\d+\s*$/.test(line)))];
}
// The errors behind an error: `cause`, and the members of an AggregateError.
// Other errors can have a field `errors` with data of the app, so it is not read.
function causesOf(error) {
    const seen = new Set([error]);
    const traces = [];
    const visit = (parent) => {
        if (typeof parent !== "object" || parent === null) {
            return;
        }
        const inner = [read(parent, "cause")];
        const members = read(parent, "name") === "AggregateError" ? read(parent, "errors") : undefined;
        for (let index = 0; Array.isArray(members) && index < MAX_CAUSES; index += 1) {
            inner.push(read(members, String(index)));
        }
        for (const cause of inner) {
            if (cause === undefined || cause === null || seen.has(cause) || traces.length >= MAX_CAUSES) {
                continue;
            }
            if (typeof cause === "object") {
                seen.add(cause);
            }
            const [title, ...frames] = traceLines(describeError(cause, describeFields));
            traces.push([`Caused by: ${title}`, ...frames.slice(0, MAX_CAUSE_FRAMES)]);
            visit(cause);
        }
    };
    try {
        visit(error);
    }
    catch {
        // An unreadable cause must not lose the error itself.
    }
    return traces;
}
// Joins the traces, with whole lines only. Each trace gets its first line, then
// each its second, and so on, so that a long trace cannot push out the others.
function fitTraces(traces, maxBytes) {
    const kept = traces.map(() => 0);
    let room = maxBytes;
    for (let line = 0; traces.some((trace) => line < trace.length); line += 1) {
        for (const [index, trace] of traces.entries()) {
            // A trace with a gap would be wrong, so it ends at its first long line.
            if (line >= trace.length || kept[index] !== line) {
                continue;
            }
            const bytes = byteLength(JSON.stringify(`${trace[line]}\n`)) - 2;
            if (bytes <= room) {
                room -= bytes;
                kept[index] = line + 1;
            }
        }
    }
    return traces.flatMap((trace, index) => trace.slice(0, kept[index])).join("\n");
}
// A detached copy of tags or extra, or nothing when it is too big or cannot
// be serialized (circular, BigInt).
function boundedContext(value) {
    if (typeof value !== "object" || value === null) {
        return undefined;
    }
    try {
        const text = JSON.stringify(value);
        if (byteLength(text) > MAX_CONTEXT_BYTES) {
            return undefined;
        }
        return JSON.parse(text);
    }
    catch {
        return undefined;
    }
}
function currentUrl() {
    try {
        const href = globalThis.location?.href;
        return typeof href === "string" ? href.replace(/[?#].*$/, "") : undefined;
    }
    catch {
        return undefined;
    }
}
function userAgent() {
    try {
        const agent = globalThis.navigator?.userAgent;
        return typeof agent === "string" ? agent.slice(0, 300) : undefined;
    }
    catch {
        return undefined;
    }
}
function buildSample(stack, traces, opts, trail, display) {
    const sample = {};
    const url = currentUrl();
    const agent = userAgent();
    const tags = boundedContext(opts?.tags);
    const extra = boundedContext(opts?.extra);
    if (url) {
        sample.url = url.slice(0, 500);
    }
    if (agent) {
        sample.user_agent = agent;
    }
    if (display) {
        const dimensions = displayContext();
        if (dimensions) {
            sample.display = dimensions;
        }
    }
    if (trail.length) {
        sample.breadcrumbs = trail.slice();
    }
    if (tags !== undefined) {
        sample.tags = tags;
    }
    if (extra !== undefined) {
        sample.extra = extra;
    }
    // Leave the stack at least a quarter of the sample.
    if (byteLength(JSON.stringify(sample)) > MAX_SAMPLE_BYTES * 0.75) {
        delete sample.extra;
    }
    if (byteLength(JSON.stringify(sample)) > MAX_SAMPLE_BYTES * 0.75) {
        delete sample.tags;
    }
    while (sample.breadcrumbs?.length && byteLength(JSON.stringify(sample)) > MAX_SAMPLE_BYTES * 0.75) {
        sample.breadcrumbs.shift();
    }
    if (traces.length > 0) {
        sample.stack = "";
        sample.stack = fitTraces(traces, MAX_SAMPLE_BYTES - byteLength(JSON.stringify(sample)));
    }
    else if (stack) {
        sample.stack = stack.slice(0, MAX_SAMPLE_BYTES);
        // Escaped and multi-byte characters make the JSON longer than the
        // string, so trim by the measured overflow until it fits.
        for (let tries = 0; tries < 8; tries += 1) {
            const overflow = byteLength(JSON.stringify(sample)) - MAX_SAMPLE_BYTES;
            if (overflow <= 0) {
                break;
            }
            sample.stack = sample.stack.slice(0, Math.max(0, sample.stack.length - overflow));
        }
    }
    return Object.keys(sample).length > 0 ? sample : undefined;
}
async function retryAfterSeconds(response) {
    const header = Number(response.headers.get("Retry-After"));
    if (Number.isFinite(header) && header > 0) {
        return header;
    }
    try {
        const body = (await response.json());
        if (typeof body.retry_after === "number" && body.retry_after > 0) {
            return body.retry_after;
        }
    }
    catch {
        // Not JSON: use the default.
    }
    return DEFAULT_RETRY_AFTER_S;
}
// A hung request must not hold the buffer forever; a timeout counts as a
// network error (back off, keep the counts).
function sendTimeout() {
    try {
        return typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(SEND_TIMEOUT_MS) : undefined;
    }
    catch {
        return undefined;
    }
}
export class Client {
    url;
    base;
    trail = [];
    // The page load or process start, not this constructor, which may run much
    // later. Workers report 0 here and count performance.now() from 1970.
    timeOrigin = globalThis.performance?.timeOrigin || 0;
    startedAt = this.timeOrigin || Date.now();
    display;
    collect;
    buffer = new Map();
    session = new Set();
    cleanups = [];
    timer;
    blockedUntil = 0;
    failures = 0;
    sending = null;
    constructor(options) {
        const separator = options.endpoint.includes("?") ? "&" : "?";
        this.url = `${options.endpoint}${separator}key=${encodeURIComponent(options.key)}`;
        this.base = { release: options.release, environment: options.environment, sdk: SDK_NAME };
        const interval = typeof options.flushInterval === "number" && options.flushInterval > 0 ? options.flushInterval : DEFAULT_FLUSH_MS;
        this.timer = setInterval(() => {
            void this.flush();
        }, interval);
        // Node: the flush timer alone must not keep the process alive.
        this.timer.unref?.();
        this.display = options.captureDisplay !== false;
        this.collect = options.breadcrumbs !== false;
        if (this.collect) {
            this.cleanups.push(observeBrowser(options.endpoint, (message, category) => this.addBreadcrumb(message, category)));
        }
        if (options.captureUnhandled !== false) {
            this.cleanups.push(installDefaultHooks(this));
        }
        if (options.captureConsole === true) {
            this.cleanups.push(installConsoleCapture(this, console));
        }
    }
    addBreadcrumb(message, category = "manual") {
        if (!this.collect || typeof message !== "string" || !message || typeof category !== "string") {
            return;
        }
        this.trail.push({ ts: Date.now(), category: category.slice(0, 24), message: message.slice(0, 160) });
        while (this.trail.length > 15 || byteLength(JSON.stringify(this.trail)) > 2400) {
            this.trail.shift();
        }
    }
    captureException(error, opts) {
        try {
            const level = opts?.level && LEVELS.has(opts.level) ? opts.level : "error";
            const { type, message, stack } = describeError(error);
            this.add(level, type, message, stack, opts, error);
        }
        catch {
            // Never throw into the host app.
        }
    }
    captureMessage(message, level = "info", opts) {
        try {
            this.add(LEVELS.has(level) ? level : "info", undefined, safeString(message), undefined, opts);
        }
        catch {
            // Never throw into the host app.
        }
    }
    /** Waits for a send in flight, then sends what is buffered. Never rejects. */
    async flush() {
        try {
            while (this.sending) {
                await this.sending;
            }
            if (this.buffer.size === 0 || Date.now() < this.blockedUntil) {
                return;
            }
            this.sending = this.send()
                .catch(() => { })
                .finally(() => {
                this.sending = null;
            });
            await this.sending;
        }
        catch {
            // Never throw into the host app.
        }
    }
    /** Page hide: one beacon of at most 60 KB, samples dropped first to fit. */
    flushOnHide(sendBeacon) {
        try {
            if (this.buffer.size === 0 || Date.now() < this.blockedUntil) {
                return;
            }
            const items = [...this.buffer.values()].slice(0, MAX_ITEMS_PER_BODY).map((item) => ({ ...item }));
            const sizes = items.map((item) => byteLength(JSON.stringify(item)) + 1);
            let total = byteLength(this.body([])) + sizes.reduce((sum, size) => sum + size, 0);
            for (let index = items.length - 1; index >= 0 && total > MAX_BODY_BYTES; index -= 1) {
                delete items[index].sample;
                const size = byteLength(JSON.stringify(items[index])) + 1;
                total -= sizes[index] - size;
                sizes[index] = size;
            }
            while (items.length > 0 && total > MAX_BODY_BYTES) {
                items.pop();
                total -= sizes.pop();
            }
            const body = this.body(items);
            if (sendBeacon(this.url, new Blob([body], { type: "text/plain" }))) {
                for (const item of items) {
                    this.buffer.delete(item.fp);
                }
            }
        }
        catch {
            // Never throw into the host app.
        }
    }
    body(items) {
        return JSON.stringify({ ...this.base, age: this.age(), items });
    }
    // Milliseconds since the page load or process start. The server compares it
    // with the time an issue was resolved, to tell a page that runs old code.
    // performance.now() ignores clock changes, but some browsers stop it while
    // the device sleeps, so the longer duration counts. A clock that jumps forward
    // makes this page look old: its events still count, and the next page that
    // hits the error reopens the issue.
    age() {
        const running = this.timeOrigin ? performance.now() : 0;
        return Math.round(Math.max(0, Date.now() - this.startedAt, running));
    }
    close() {
        clearInterval(this.timer);
        for (const cleanup of this.cleanups.splice(0).reverse()) {
            try {
                cleanup();
            }
            catch {
                // Ignore: closing must not throw.
            }
        }
    }
    add(level, type, message, stack, opts, error) {
        const fp = fingerprintOf({ level, type: type ?? "", message, stack, fingerprint: opts?.fingerprint });
        const now = Date.now();
        const buffered = this.buffer.get(fp);
        if (buffered) {
            buffered.count = Math.min(MAX_COUNT, buffered.count + 1);
            buffered.last_ts = now;
            return;
        }
        if (this.buffer.size >= MAX_BUFFER_ISSUES) {
            return;
        }
        if (!this.session.has(fp)) {
            if (this.session.size >= MAX_SESSION_ISSUES) {
                return;
            }
            this.session.add(fp);
        }
        const causes = causesOf(error);
        const traces = causes.length > 0 ? [traceLines({ type: type ?? "Error", message, stack }), ...causes] : [];
        this.buffer.set(fp, {
            fp,
            level,
            type: type?.slice(0, MAX_TYPE),
            message: message.slice(0, MAX_MESSAGE),
            count: 1,
            first_ts: now,
            last_ts: now,
            sample: buildSample(stack, traces, opts, this.trail, this.display),
        });
    }
    async send() {
        if (this.buffer.size === 0 || Date.now() < this.blockedUntil) {
            return;
        }
        const chunks = this.split([...this.buffer.values()]);
        this.buffer.clear();
        for (let index = 0; index < chunks.length; index += 1) {
            const unsent = chunks.slice(index).flat();
            let response;
            try {
                response = await fetch(this.url, {
                    method: "POST",
                    headers: { "Content-Type": "text/plain" },
                    body: this.body(chunks[index]),
                    signal: sendTimeout(),
                });
            }
            catch {
                this.backOff();
                this.restore(unsent);
                return;
            }
            if (response.ok) {
                this.failures = 0;
                continue;
            }
            if (response.status === 429) {
                this.blockedUntil = Date.now() + (await retryAfterSeconds(response)) * 1000;
                this.restore(unsent);
                return;
            }
            if (response.status >= 500) {
                this.backOff();
                this.restore(unsent);
                return;
            }
            // Any other 4xx (400, 401, 413): the server will never take this batch.
        }
    }
    split(items) {
        const overhead = byteLength(this.body([]));
        const chunks = [];
        let chunk = [];
        let size = overhead;
        for (const item of items) {
            const itemSize = byteLength(JSON.stringify(item)) + 1;
            if (chunk.length > 0 && (size + itemSize > MAX_BODY_BYTES || chunk.length >= MAX_ITEMS_PER_BODY)) {
                chunks.push(chunk);
                chunk = [];
                size = overhead;
            }
            chunk.push(item);
            size += itemSize;
        }
        if (chunk.length > 0) {
            chunks.push(chunk);
        }
        return chunks;
    }
    backOff() {
        const wait = Math.min(BACKOFF_MAX_MS, BACKOFF_START_MS * 2 ** this.failures);
        this.failures += 1;
        this.blockedUntil = Date.now() + wait;
    }
    // Unsent items go back into the buffer, merged with anything captured
    // since, so counts are not lost.
    restore(items) {
        for (const item of items) {
            const buffered = this.buffer.get(item.fp);
            if (!buffered) {
                if (this.buffer.size < MAX_BUFFER_ISSUES) {
                    this.buffer.set(item.fp, item);
                }
                continue;
            }
            buffered.count = Math.min(MAX_COUNT, buffered.count + item.count);
            buffered.first_ts = Math.min(buffered.first_ts, item.first_ts);
            buffered.last_ts = Math.max(buffered.last_ts, item.last_ts);
            buffered.sample = item.sample ?? buffered.sample;
        }
    }
}
let current = null;
export function init(options) {
    try {
        current?.close();
        current = null;
        if (!options || typeof options.endpoint !== "string" || options.endpoint === "" || typeof options.key !== "string" || options.key === "") {
            return null;
        }
        current = new Client(options);
        return current;
    }
    catch {
        return null;
    }
}
export function addBreadcrumb(message, category = "manual") {
    current?.addBreadcrumb(message, category);
}
export function captureException(error, opts) {
    current?.captureException(error, opts);
}
export function captureMessage(message, level, opts) {
    current?.captureMessage(message, level, opts);
}
export function flush() {
    return current ? current.flush() : Promise.resolve();
}
