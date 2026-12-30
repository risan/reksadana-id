import { isNoise } from "./noise.js";
const EXIT_FLUSH_MS = 2000;
export function safeString(value) {
    try {
        if (typeof value === "string") {
            return value;
        }
        if (value instanceof Error) {
            return String(value);
        }
        if (typeof value === "object" && value !== null) {
            return JSON.stringify(value) ?? String(value);
        }
        return String(value);
    }
    catch {
        return "[unprintable]";
    }
}
export function installDefaultHooks(client, captureNoise = false) {
    const scope = globalThis;
    if (scope.window && scope.document && typeof scope.window.addEventListener === "function") {
        return installBrowserHooks(client, scope.window, captureNoise);
    }
    if (scope.process && typeof scope.process.on === "function") {
        return installNodeHooks(client, scope.process);
    }
    return () => { };
}
export function installBrowserHooks(client, win, captureNoise = false) {
    const capture = (error, file) => {
        try {
            // Only texts: turning a big object into text here would block the page.
            const { message, stack } = Object(error);
            const text = typeof error === "string" ? error : message;
            if (!captureNoise && isNoise(typeof text === "string" ? text : "", typeof stack === "string" ? stack : "", file)) {
                return;
            }
        }
        catch {
            // An error that cannot be read is still an error.
        }
        client.captureException(error);
    };
    const onError = (event) => {
        const errorEvent = event;
        capture(errorEvent.error ?? errorEvent.message, errorEvent.filename);
    };
    const onRejection = (event) => {
        capture(event.reason);
    };
    const sendOnHide = () => {
        try {
            const navigatorRef = win.navigator;
            if (navigatorRef && typeof navigatorRef.sendBeacon === "function") {
                client.flushOnHide((url, data) => navigatorRef.sendBeacon(url, data));
            }
            else {
                void client.flush();
            }
        }
        catch {
            // Never throw into the host app.
        }
    };
    const onVisibility = () => {
        if (win.document.visibilityState === "hidden") {
            sendOnHide();
        }
    };
    win.addEventListener("error", onError);
    win.addEventListener("unhandledrejection", onRejection);
    win.addEventListener("pagehide", sendOnHide);
    win.document.addEventListener("visibilitychange", onVisibility);
    return () => {
        win.removeEventListener("error", onError);
        win.removeEventListener("unhandledrejection", onRejection);
        win.removeEventListener("pagehide", sendOnHide);
        win.document.removeEventListener("visibilitychange", onVisibility);
    };
}
function printable(error) {
    if (error instanceof Error && typeof error.stack === "string") {
        return error.stack;
    }
    return `Uncaught ${safeString(error)}`;
}
export function installNodeHooks(client, proc) {
    // Without a listener for rejections, Node gives them to the listeners for
    // uncaught exceptions. Ours must not take them away from the app.
    const handOver = (error) => {
        const others = proc.rawListeners("uncaughtException").filter((listener) => listener !== onException);
        for (const listener of others) {
            listener.call(proc, error instanceof Error ? error : new Error(safeString(error), { cause: error }), "unhandledRejection");
        }
        return others.length > 0;
    };
    // Adding a listener turns off Node's own crash. When ours is the only one,
    // crash the way Node would (print, exit 1) once the event is sent.
    const fatal = (event) => (error) => {
        try {
            client.captureException(error);
            if (proc.listenerCount(event) > 1 || (event === "unhandledRejection" && handOver(error))) {
                void client.flush();
                return;
            }
            let exited = false;
            const exit = () => {
                if (exited) {
                    return;
                }
                exited = true;
                clearTimeout(timer);
                proc.stderr.write(`${printable(error)}\n`);
                proc.exit(1);
            };
            const timer = setTimeout(exit, EXIT_FLUSH_MS);
            void client.flush().then(exit);
        }
        catch {
            proc.exit(1);
        }
    };
    const reportException = fatal("uncaughtException");
    const reportRejection = fatal("unhandledRejection");
    // With --unhandled-rejections=strict, Node gives a rejection to these listeners first, and then as a rejection too.
    let raised = false;
    const onException = (error, origin) => {
        raised = origin === "unhandledRejection";
        reportException(error);
    };
    const onRejection = (error) => {
        if (raised) {
            raised = false;
            return;
        }
        reportRejection(error);
    };
    const onBeforeExit = () => {
        void client.flush();
    };
    proc.on("uncaughtException", onException);
    proc.on("unhandledRejection", onRejection);
    proc.on("beforeExit", onBeforeExit);
    return () => {
        proc.off("uncaughtException", onException);
        proc.off("unhandledRejection", onRejection);
        proc.off("beforeExit", onBeforeExit);
    };
}
export function installConsoleCapture(client, con) {
    const original = { error: con.error, warn: con.warn };
    let capturing = false;
    let closed = false;
    const wrap = (method, level) => function (...args) {
        original[method].apply(con, args);
        // A console call made while capturing must not capture again.
        if (capturing || closed) {
            return;
        }
        capturing = true;
        try {
            client.captureConsole(args, level);
        }
        finally {
            capturing = false;
        }
    };
    const wrapped = { error: wrap("error", "error"), warn: wrap("warn", "warning") };
    Object.assign(con, wrapped);
    return () => {
        closed = true;
        // Another library can have wrapped the console after us. Its wrapper stays.
        for (const method of ["error", "warn"]) {
            if (con[method] === wrapped[method]) {
                con[method] = original[method];
            }
        }
    };
}
