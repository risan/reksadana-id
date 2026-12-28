import { Client, isOff } from "./index.js";
import { redactPath } from "./redact.js";
const HANDLERS = ["fetch", "scheduled", "queue", "email"];
const MAX_REQUEST = 200;
// A copy, so that a later change of the object cannot send from a skipped
// environment. undefined when nothing is sent, also because the options are wrong.
function usable(options) {
    try {
        const copy = { ...options };
        return isOff(copy) ? undefined : copy;
    }
    catch {
        return undefined;
    }
}
function tagsOf(name, event, redact) {
    if (name !== "fetch") {
        return { handler: name };
    }
    try {
        const { method, url } = event;
        const { pathname } = new URL(url);
        return { handler: name, request: `${method} ${redact ? redactPath(pathname) : pathname}`.slice(0, MAX_REQUEST) };
    }
    catch {
        return { handler: name };
    }
}
/** Never throws, and changes nothing about the answer of the Worker. */
export function workerClient(options) {
    const settings = usable(options);
    const send = (context, work) => {
        if (!settings) {
            return;
        }
        let client;
        try {
            // One for each error, because a Worker cannot share timers and requests between its events.
            const own = new Client({ ...settings, captureUnhandled: false, captureConsole: false, breadcrumbs: false, captureDisplay: false });
            client = own;
            const working = work(own);
            context.waitUntil(Promise.resolve(working).then(() => own.flush()).finally(() => own.close()));
        }
        catch {
            client?.close();
        }
    };
    const watched = (handler, name, original) => (event, env, context) => {
        const report = (error) => {
            send(context, (client) => client.captureException(error, { tags: tagsOf(name, event, settings?.redact === true) }));
            throw error;
        };
        let result;
        try {
            result = original.call(handler, event, env, context);
        }
        catch (error) {
            return report(error);
        }
        // A handler may also answer without a promise.
        return result instanceof Promise ? result.catch(report) : result;
    };
    return {
        captureException(error, context, opts) {
            send(context, (client) => client.captureException(error, opts));
        },
        captureMessage(message, context, level, opts) {
            send(context, (client) => client.captureMessage(message, level, opts));
        },
        checkIn(name, every, context) {
            send(context, (client) => client.checkIn(name, every));
        },
        watch(handler) {
            // A class makes its own objects, so there is nothing to wrap here.
            if (!settings || typeof handler === "function") {
                return handler;
            }
            // Not a spread, which loses inherited handlers and runs every getter.
            const properties = Object.getOwnPropertyDescriptors(handler);
            for (const name of HANDLERS) {
                const original = handler[name];
                if (typeof original === "function") {
                    properties[name] = { value: watched(handler, name, original), enumerable: true, configurable: true, writable: true };
                }
            }
            return Object.create(Object.getPrototypeOf(handler), properties);
        },
    };
}
