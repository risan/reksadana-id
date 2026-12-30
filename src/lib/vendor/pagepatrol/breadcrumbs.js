export function displayContext() {
    try {
        const { innerWidth, innerHeight, screen } = window;
        if (innerWidth && innerHeight) {
            return {
                viewport: [innerWidth, innerHeight],
                screen: screen && [screen.width, screen.height],
            };
        }
    }
    catch {
        // Screens may be inaccessible in embedded browsers.
    }
    return undefined;
}
function locationOf(value) {
    try {
        const url = new URL(value, window.document?.baseURI ?? window.location.href);
        if (url.protocol === "https:" || url.protocol === "http:") {
            return { path: url.pathname, endpoint: url.origin + url.pathname };
        }
    }
    catch {
        // Never fall back to copying a raw URL.
    }
    return { path: "", endpoint: "" };
}
let listeners = new Set();
const restore = [];
// Share hooks across clients and leave later third-party wrappers intact.
function observe(object, key, wrap) {
    try {
        const original = object[key];
        if (typeof original !== "function") {
            return;
        }
        const wrapped = wrap(original);
        object[key] = wrapped;
        restore.push(() => {
            if (object[key] === wrapped) {
                object[key] = original;
            }
        });
    }
    catch {
        // Some hosts freeze browser APIs.
    }
}
function install(subscribers) {
    function emit(category, message, requestPath) {
        for (const listener of subscribers) {
            if (requestPath === undefined || listener.endpoint !== requestPath) {
                listener.record(message, category);
            }
        }
    }
    // An app can write its filters to the address many times. One step for each page keeps room for the others.
    let page = locationOf(window.location.href).path;
    const navigate = () => {
        const { path } = locationOf(window.location.href);
        if (path !== page) {
            page = path;
            emit("navigation", path);
        }
    };
    const click = (event) => {
        const element = event.target instanceof Element ? event.target.closest("a, button, input, select, [role=button]") : null;
        if (element) {
            emit("click", element.localName);
        }
    };
    window.addEventListener("click", click, true);
    window.addEventListener("popstate", navigate);
    restore.push(() => window.removeEventListener("click", click, true), () => window.removeEventListener("popstate", navigate));
    for (const key of ["pushState", "replaceState"]) {
        observe(window.history, key, (original) => function (...args) {
            original.apply(this, args);
            navigate();
        });
    }
    for (const key of ["warn", "error"]) {
        observe(window.console, key, (original) => function (...args) {
            original.apply(window.console, args);
            emit("console", "console." + key);
        });
    }
    observe(window, "fetch", (original) => async function (input, init) {
        // The document can navigate before a relative request fails.
        let path = "";
        let endpoint = "";
        let verb = "HTTP";
        try {
            const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
            ({ path, endpoint } = locationOf(url));
            const method = init?.method ?? (input instanceof Request ? input.method : "GET");
            if (/^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/i.test(method)) {
                verb = method.toUpperCase();
            }
        }
        catch {
            // Invalid fetch arguments must retain their original error.
        }
        const report = (status) => emit("fetch", verb + " " + path + " · " + status, endpoint);
        try {
            const response = await original.call(this, input, init);
            if (response.status >= 400) {
                report(String(response.status));
            }
            return response;
        }
        catch (error) {
            report("failed");
            throw error;
        }
    });
}
export function observeBrowser(endpoint, record) {
    if (typeof window === "undefined" || !window.location || !window.addEventListener) {
        return () => { };
    }
    if (listeners.size === 0) {
        // A later wrapper can retain our old callbacks. Leave those callbacks
        // bound to the emptied set, including any fetch still in flight.
        listeners = new Set();
        install(listeners);
    }
    const listener = { endpoint: locationOf(endpoint).endpoint, record };
    listeners.add(listener);
    record(locationOf(window.location.href).path, "navigation");
    return () => {
        listeners.delete(listener);
        if (listeners.size === 0) {
            for (const reset of restore.splice(0).reverse()) {
                reset();
            }
        }
    };
}
