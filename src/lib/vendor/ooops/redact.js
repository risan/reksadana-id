import { normalizeMessage } from "./fingerprint.js";
// Longer than any message that is sent, and short enough for these expressions.
const MAX_SCAN = 5000;
// What a JavaScript engine or a browser quotes here is a name from code, not a value.
const ENGINE = [
    /^Cannot (?:read|set) properties of (?:undefined|null) \((?:reading|setting) '[A-Za-z_$][\w$]*'\)$/,
    /^(?:undefined|null) is not an object \(evaluating '[\w$.]+'\)$/,
    /^can't access property "[A-Za-z_$][\w$]*", [\w$.]+ is (?:undefined|null)$/,
];
const BROWSER_CALL = /^Failed to (?:execute|construct|read|set) (?:the )?'\w+'(?: property)?(?: (?:on|from) '\w+')?: /;
// From the first opening quote to the last closing one, because a value can hold
// quotes too. A quote between two letters is an apostrophe, and `\"` closes nothing.
const QUOTED = /(^|\W)["'`“„‘«](?:[^]*[^\\])?["'`”“’»](?!\w)/;
const NEVER_CLOSED = /(^|\W)["'`“„‘«][^]*$/;
const ERROR_NAME = /^[A-Za-z_$][\w$]{0,60}$/;
const FUNCTION_NAME = /^(?:(?:async|new|get|set)\s)*[\w$.<>#*/]{1,200}(?: \[as [\w$.#<>]{1,200}\])?$/;
const BUILT_IN = /^(?:<anonymous>|\[native code\]|native|node:[\w/.-]+)(?::\d+){0,2}$/;
// Code in a Cloudflare Worker has no address, only a name: index.js, or cloudflare-internal:d1-api.
const WORKER_MODULE = /^(?:[\w.-]+\.[cm]?js|cloudflare(?:-internal)?:[\w/-]+)(?::\d+){2}$/;
// A message without what a visitor can put into it: quoted text, links and paths,
// email addresses and numbers.
export function redactText(message) {
    const call = BROWSER_CALL.exec(message)?.[0] ?? "";
    if (ENGINE.some((pattern) => pattern.test(message))) {
        return message.slice(0, MAX_SCAN);
    }
    const start = message.slice(call.length, MAX_SCAN);
    // The closing quote of a long message can be in the part that is gone.
    const closed = message.length > MAX_SCAN ? start : start.replace(QUOTED, "$1<text>");
    const text = closed
        .replace(NEVER_CLOSED, "$1<text>")
        .replace(/\S+/g, (word) => {
        if (/[/\\]|\b(?:data|blob|mailto|tel):/i.test(word)) {
            return "<url>";
        }
        return /@|%40/.test(word) ? "<email>" : word;
    });
    return call + normalizeMessage(text);
}
export function redactName(name) {
    return ERROR_NAME.test(name) ? name : "Error";
}
// Keeps the names of folders and files. An address encodes what is not plain text,
// so a part with an encoded space, quote or letter is not such a name.
function redactFilePath(path) {
    const parts = path.replace(/[?#][^]*$/, "").split("/");
    return parts.map((part) => {
        if (/@|%40/.test(part)) {
            return "<email>";
        }
        return /["'\s]|%2[027]|%[89a-f]/i.test(part) ? "<text>" : part;
    }).join("/");
}
// The path of a page or a request, which can hold an ID or an amount too.
export function redactPath(path) {
    return redactFilePath(path).split("/").map(redactSegment).join("/");
}
// An address can encode any character, so the number counts as it reads.
function redactSegment(part) {
    let text;
    try {
        text = decodeURIComponent(part);
    }
    catch {
        return "<text>";
    }
    if (/^[+-]?\d[\d.,-]*$/.test(text)) {
        return "<n>";
    }
    if (text === part) {
        return part;
    }
    if (text.includes("@")) {
        return "<email>";
    }
    // An encoded slash hides more parts, and a rest of `%` hides more encoding.
    return /[/\\%"'\s]|[^\x20-\x7e]/.test(text) ? "<text>" : part;
}
function redactLocation(location, isWorker) {
    if (BUILT_IN.test(location) || (isWorker && WORKER_MODULE.test(location))) {
        return location;
    }
    const [, address, position] = /^((?:[a-z][\w+.-]*:\/)?\/\S*?)((?::\d+){1,2})$/i.exec(location) ?? [];
    if (address === undefined) {
        return undefined;
    }
    const [, origin, path] = /^([a-z][\w+.-]*:\/\/[^/?#@]*)?([^]*)$/i.exec(address);
    return (origin ?? "") + redactFilePath(path) + position;
}
// Builds each line of a stack again from the parts that are known. What is not a
// frame, such as a line of the message, is left out. The names in a Worker look like
// other text, so `isWorker` needs a stack without its message.
export function redactFrames(stack, isWorker = false) {
    const frames = [];
    for (const line of stack.split("\n")) {
        const v8 = /^\s*at (?:(.*) \((.*)\)|(?:async )?(\S+))\s*$/.exec(line);
        // The name of a function can hold an `@`, so the address must look like one.
        const other = /^([^]*?)@((?:[a-z][\w+.-]*:\/)?\/[^]*|\[native code\])$/i.exec(line);
        const [name = "", place] = v8 ? [v8[1], v8[2] ?? v8[3]] : [other?.[1], other?.[2]];
        const location = place === undefined ? undefined : redactLocation(place.trim(), isWorker);
        if (location === undefined) {
            continue;
        }
        const known = FUNCTION_NAME.test(name) ? name : "";
        if (v8) {
            frames.push(known ? `    at ${known} (${location})` : `    at ${location}`);
        }
        else {
            frames.push(`${known}@${location}`);
        }
    }
    return frames;
}
