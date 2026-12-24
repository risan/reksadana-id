// Written by scripts/export-app.mjs in Ooops. Do not edit.

// scripts/app-maps.mjs
import { readdir as readdir2, rm } from "node:fs/promises";
import { join } from "node:path";

// scripts/upload-maps.mjs
import { readdir, readFile, stat } from "node:fs/promises";
import { resolve as resolve2, relative, sep } from "node:path";
import { setTimeout } from "node:timers/promises";

// node_modules/@jridgewell/sourcemap-codec/dist/sourcemap-codec.mjs
var comma = ",".charCodeAt(0);
var semicolon = ";".charCodeAt(0);
var chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
var intToChar = new Uint8Array(64);
var charToInt = new Uint8Array(128);
for (let i = 0; i < chars.length; i++) {
  const c = chars.charCodeAt(i);
  intToChar[i] = c;
  charToInt[c] = i;
}
var bufLength = 1024 * 16;

// node_modules/@jridgewell/resolve-uri/dist/resolve-uri.mjs
var schemeRegex = /^[\w+.-]+:\/\//;
var urlRegex = /^([\w+.-]+:)\/\/([^@/#?]*@)?(\[[^\]]+\]|[^:/#?]*)(:\d+)?(\/[^#?]*)?(\?[^#]*)?(#.*)?/;
var fileRegex = /^file:(?:\/\/((?![a-z]:)[^/#?]*)?)?(\/?[^#?]*)(\?[^#]*)?(#.*)?/i;
function isAbsoluteUrl(input) {
  return schemeRegex.test(input);
}
function isSchemeRelativeUrl(input) {
  return input.startsWith("//");
}
function isAbsolutePath(input) {
  return input.startsWith("/");
}
function isFileUrl(input) {
  return input.startsWith("file:");
}
function isRelative(input) {
  return /^[.?#]/.test(input);
}
function parseAbsoluteUrl(input) {
  const match = urlRegex.exec(input);
  return makeUrl(match[1], match[2] || "", match[3], match[4] || "", match[5] || "/", match[6] || "", match[7] || "");
}
function parseFileUrl(input) {
  const match = fileRegex.exec(input);
  const path = match[2];
  return makeUrl("file:", "", match[1] || "", "", isAbsolutePath(path) ? path : "/" + path, match[3] || "", match[4] || "");
}
function makeUrl(scheme, user, host, port, path, query, hash) {
  return {
    scheme,
    user,
    host,
    port,
    path,
    query,
    hash,
    type: 7
  };
}
function parseUrl(input) {
  if (isSchemeRelativeUrl(input)) {
    const url2 = parseAbsoluteUrl("http:" + input);
    url2.scheme = "";
    url2.type = 6;
    return url2;
  }
  if (isAbsolutePath(input)) {
    const url2 = parseAbsoluteUrl("http://foo.com" + input);
    url2.scheme = "";
    url2.host = "";
    url2.type = 5;
    return url2;
  }
  if (isFileUrl(input))
    return parseFileUrl(input);
  if (isAbsoluteUrl(input))
    return parseAbsoluteUrl(input);
  const url = parseAbsoluteUrl("http://foo.com/" + input);
  url.scheme = "";
  url.host = "";
  url.type = input ? input.startsWith("?") ? 3 : input.startsWith("#") ? 2 : 4 : 1;
  return url;
}
function stripPathFilename(path) {
  if (path.endsWith("/.."))
    return path;
  const index = path.lastIndexOf("/");
  return path.slice(0, index + 1);
}
function mergePaths(url, base) {
  normalizePath(base, base.type);
  if (url.path === "/") {
    url.path = base.path;
  } else {
    url.path = stripPathFilename(base.path) + url.path;
  }
}
function normalizePath(url, type) {
  const rel = type <= 4;
  const pieces = url.path.split("/");
  let pointer = 1;
  let positive = 0;
  let addTrailingSlash = false;
  for (let i = 1; i < pieces.length; i++) {
    const piece = pieces[i];
    if (!piece) {
      addTrailingSlash = true;
      continue;
    }
    addTrailingSlash = false;
    if (piece === ".")
      continue;
    if (piece === "..") {
      if (positive) {
        addTrailingSlash = true;
        positive--;
        pointer--;
      } else if (rel) {
        pieces[pointer++] = piece;
      }
      continue;
    }
    pieces[pointer++] = piece;
    positive++;
  }
  let path = "";
  for (let i = 1; i < pointer; i++) {
    path += "/" + pieces[i];
  }
  if (!path || addTrailingSlash && !path.endsWith("/..")) {
    path += "/";
  }
  url.path = path;
}
function resolve(input, base) {
  if (!input && !base)
    return "";
  const url = parseUrl(input);
  let inputType = url.type;
  if (base && inputType !== 7) {
    const baseUrl = parseUrl(base);
    const baseType = baseUrl.type;
    switch (inputType) {
      case 1:
        url.hash = baseUrl.hash;
      // fall through
      case 2:
        url.query = baseUrl.query;
      // fall through
      case 3:
      case 4:
        mergePaths(url, baseUrl);
      // fall through
      case 5:
        url.user = baseUrl.user;
        url.host = baseUrl.host;
        url.port = baseUrl.port;
      // fall through
      case 6:
        url.scheme = baseUrl.scheme;
    }
    if (baseType > inputType)
      inputType = baseType;
  }
  normalizePath(url, inputType);
  const queryHash = url.query + url.hash;
  switch (inputType) {
    // This is impossible, because of the empty checks at the start of the function.
    // case UrlType.Empty:
    case 2:
    case 3:
      return queryHash;
    case 4: {
      const path = url.path.slice(1);
      if (!path)
        return queryHash || ".";
      if (isRelative(base || input) && !isRelative(path)) {
        return "./" + path + queryHash;
      }
      return path + queryHash;
    }
    case 5:
      return url.path + queryHash;
    default:
      return url.scheme + "//" + url.user + url.host + url.port + url.path + queryHash;
  }
}

// dashboard/node_modules/@jridgewell/trace-mapping/dist/trace-mapping.mjs
function stripFilename(path) {
  if (!path) return "";
  const index = path.lastIndexOf("/");
  return path.slice(0, index + 1);
}
function resolver(mapUrl, sourceRoot) {
  const from = stripFilename(mapUrl);
  const prefix = sourceRoot ? sourceRoot + "/" : "";
  return (source) => resolve(prefix + (source || ""), from);
}
var COLUMN = 0;
function maybeSort(mappings, owned) {
  const unsortedIndex = nextUnsortedSegmentLine(mappings, 0);
  if (unsortedIndex === mappings.length) return mappings;
  if (!owned) mappings = mappings.slice();
  for (let i = unsortedIndex; i < mappings.length; i = nextUnsortedSegmentLine(mappings, i + 1)) {
    mappings[i] = sortSegments(mappings[i], owned);
  }
  return mappings;
}
function nextUnsortedSegmentLine(mappings, start) {
  for (let i = start; i < mappings.length; i++) {
    if (!isSorted(mappings[i])) return i;
  }
  return mappings.length;
}
function isSorted(line) {
  for (let j = 1; j < line.length; j++) {
    if (line[j][COLUMN] < line[j - 1][COLUMN]) {
      return false;
    }
  }
  return true;
}
function sortSegments(line, owned) {
  if (!owned) line = line.slice();
  return line.sort(sortComparator);
}
function sortComparator(a, b) {
  return a[COLUMN] - b[COLUMN];
}
function memoizedState() {
  return {
    lastKey: -1,
    lastNeedle: -1,
    lastIndex: -1
  };
}
function parse(map) {
  return typeof map === "string" ? JSON.parse(map) : map;
}
var TraceMap = class {
  constructor(map, mapUrl) {
    const isString = typeof map === "string";
    if (!isString && map._decodedMemo) return map;
    const parsed = parse(map);
    const { version, file, names, sourceRoot, sources, sourcesContent } = parsed;
    this.version = version;
    this.file = file;
    this.names = names || [];
    this.sourceRoot = sourceRoot;
    this.sources = sources;
    this.sourcesContent = sourcesContent;
    this.ignoreList = parsed.ignoreList || parsed.x_google_ignoreList || void 0;
    const resolve3 = resolver(mapUrl, sourceRoot);
    this.resolvedSources = sources.map(resolve3);
    const { mappings } = parsed;
    if (typeof mappings === "string") {
      this._encoded = mappings;
      this._decoded = void 0;
    } else if (Array.isArray(mappings)) {
      this._encoded = void 0;
      this._decoded = maybeSort(mappings, isString);
    } else if (parsed.sections) {
      throw new Error(`TraceMap passed sectioned source map, please use FlattenMap export instead`);
    } else {
      throw new Error(`invalid source map: ${JSON.stringify(parsed)}`);
    }
    this._decodedMemo = memoizedState();
    this._bySources = void 0;
    this._bySourceMemos = void 0;
  }
};

// dashboard/map-validation.js
function publishableAsset(asset) {
  return typeof asset === "string" && asset.length <= 1024 && /^\/(?!\/)[^#\s]+$/.test(asset);
}
function checkMapAsset(trace, asset) {
  if (trace.file !== void 0 && trace.file !== null) {
    if (typeof trace.file !== "string" || trace.file.split("/").pop() !== decodeURIComponent(asset.split("?")[0].split("/").pop())) {
      throw new Error(
        "Map file does not match the selected asset. Choose its exact generated asset path."
      );
    }
  }
}
var alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
var digits = new Int8Array(128).fill(-1);
for (let i = 0; i < alphabet.length; i++) {
  digits[alphabet.charCodeAt(i)] = i;
}
function validateMap(map, { upload = false } = {}) {
  if (!map || map.version !== 3 || !Array.isArray(map.sources) || !Array.isArray(map.names) || typeof map.mappings !== "string" || map.sections !== void 0 || !map.sources.every((source) => typeof source === "string") || !map.names.every((name) => typeof name === "string") || map.sourceRoot !== void 0 && typeof map.sourceRoot !== "string") {
    throw new Error("Unsupported source map. Choose a standard version 3 .map file.");
  }
  const { mappings } = map;
  if (upload && mappings.length > 2e5) {
    if (/[^A-Za-z0-9+/,;]/.test(mappings) || /[g-z0-9+/](?:[,;]|$)/.test(mappings)) {
      throw new Error("Invalid source map encoding.");
    }
    return;
  }
  const positions = [0, 0, 0, 0, 0];
  let field = 0;
  let shift = 0;
  let value = 0;
  let segments = 0;
  let separators = 0;
  for (let i = 0; i <= mappings.length; i++) {
    const code = mappings.charCodeAt(i);
    if (i === mappings.length || code === 44 || code === 59) {
      const emptyLine = field === 0 && code !== 44 && mappings[i - 1] !== ",";
      if (shift !== 0 || !emptyLine && field !== 1 && field !== 4 && field !== 5) {
        throw new Error("Invalid source map segment.");
      }
      if (!emptyLine) {
        segments++;
      }
      if (i < mappings.length) {
        separators++;
      }
      if (segments > 5e5 || separators > 5e5) {
        throw new Error("Source map has too many lines or segments.");
      }
      if (code === 59) {
        positions[0] = 0;
      }
      field = 0;
      continue;
    }
    const digit = digits[code];
    if (digit === void 0 || digit < 0 || field >= 5 || shift > 30 || shift === 30 && digit > 3) {
      throw new Error("Invalid source map encoding.");
    }
    value |= (digit & 31) << shift;
    if (digit & 32) {
      shift += 5;
      continue;
    }
    const delta = value & 1 ? -(value >>> 1) : value >>> 1;
    const next = positions[field] + delta;
    if (value === 1 || next < 0 || next > 2147483647 || field === 1 && next >= map.sources.length || field === 4 && next >= map.names.length) {
      throw new Error("Invalid source map position.");
    }
    positions[field++] = next;
    shift = 0;
    value = 0;
  }
}

// dashboard/trace.js
var MAX_MAP_BYTES = 10 * 1024 * 1024;
var SOURCE_BUDGET = 256 * 1024;
function assetPath(value) {
  try {
    const url = new URL(value, "https://local.invalid");
    if (!["https:", "http:"].includes(url.protocol)) {
      return null;
    }
    return url.pathname + url.search;
  } catch {
    return null;
  }
}
function parseMap(text, sourceBudget) {
  if (typeof text !== "string" || new TextEncoder().encode(text).length > MAX_MAP_BYTES) {
    throw new Error("Choose a source map smaller than 10 MiB.");
  }
  const map = JSON.parse(text);
  validateMap(map);
  if (map.sourcesContent !== void 0 && (!Array.isArray(map.sourcesContent) || !map.sourcesContent.every((source) => source === null || typeof source === "string"))) {
    throw new Error("Invalid source content in map.");
  }
  if (sourceBudget) {
    const cost = map.sources.length * (64 + (map.sourceRoot?.length ?? 0));
    if (cost > sourceBudget.remaining) {
      throw new Error("Source map exceeds the source path budget.");
    }
    sourceBudget.remaining -= cost;
  }
  return new TraceMap(map);
}

// instance.mjs
var hostname = "errors.risanb.com";

// scripts/upload-maps.mjs
var origin = `https://${hostname}`;
var USAGE = "Usage: npm run publish:maps -- <project-id> <exact-release> <build-dir> [url-prefix]";
var ATTEMPTS = 3;
var REQUEST_TIMEOUT = 3e4;
var OUT_OF_TIME = { problem: "time limit", stop: true };
async function readMap(root, path, prefix) {
  const name = relative(root, path).slice(0, -4).split(sep).join("/").replace(/[%?#\\]/g, encodeURIComponent);
  const asset = assetPath(prefix.replace(/\/$/, "") + "/" + name);
  if (!publishableAsset(asset)) {
    return { problem: "unsupported asset path" };
  }
  try {
    if ((await stat(path)).size > MAX_MAP_BYTES) {
      return { problem: "map over 10 MiB" };
    }
    const text = await readFile(path, "utf8");
    checkMapAsset(parseMap(text), asset);
    const { version, sources, names, mappings, file, sourceRoot } = JSON.parse(text);
    return { asset, map: { version, sources, names, mappings, file, sourceRoot } };
  } catch {
    return { problem: "invalid source map or mismatched generated filename" };
  }
}
async function sendMap(url, headers, body, request, retryDelay, left) {
  let result;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    if (attempt > 1) {
      if (left() <= retryDelay) {
        return OUT_OF_TIME;
      }
      await setTimeout(retryDelay);
    }
    const time = left();
    if (time < 1) {
      return OUT_OF_TIME;
    }
    try {
      const response = await request(url, {
        method: "PUT",
        headers: { ...headers, "Content-Type": "application/json" },
        redirect: "manual",
        signal: AbortSignal.timeout(Math.ceil(Math.min(REQUEST_TIMEOUT, time))),
        body
      });
      result = { status: response.status, text: await response.text() };
    } catch {
      result = null;
    }
    if (result && result.status < 500) {
      break;
    }
  }
  if (!result) {
    return left() < 1 ? OUT_OF_TIME : { problem: "no answer from the server", stop: true };
  }
  const { status, text } = result;
  if (status >= 400) {
    return { problem: "HTTP " + status, stop: status === 401 || status === 429 };
  }
  return isStored(text) && status === 200 ? {} : { problem: "unexpected answer, HTTP " + status, stop: true };
}
function isStored(text) {
  try {
    return JSON.parse(text).ok === true;
  } catch {
    return false;
  }
}
async function sendMaps(release, directory, prefix, connect, request, { retryDelay = 1e3, timeLimit = 18e4 } = {}) {
  const end = performance.now() + timeLimit;
  const left = () => end - performance.now();
  if (!release || release.length > 200 || !directory || !/^\/(?!\/)[^?#\\\s]*$/.test(prefix) || new URL(prefix, origin).pathname !== prefix) {
    throw new Error(USAGE);
  }
  const root = resolve2(directory);
  const paths = (await readdir(root, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile() && /\.[cm]?js\.map$/.test(entry.name)).map((entry) => resolve2(entry.parentPath, entry.name)).sort();
  if (!paths.length) {
    throw new Error("No generated JavaScript maps found.");
  }
  const { path: endpoint, headers, fields } = await connect();
  const problems = /* @__PURE__ */ new Set();
  let stored = 0;
  for (const path of paths) {
    if (left() < 1) {
      problems.add(OUT_OF_TIME.problem);
      break;
    }
    const { asset, map, problem } = await readMap(root, path, prefix);
    if (problem) {
      problems.add(problem);
      continue;
    }
    const body = JSON.stringify({ ...fields, release, asset, map });
    const outcome = await sendMap(origin + endpoint, headers, body, request, retryDelay, left);
    if (!outcome.problem) {
      stored += 1;
      continue;
    }
    problems.add(outcome.problem);
    if (outcome.stop) {
      break;
    }
  }
  if (problems.size) {
    throw new Error("Map publication failed: " + stored + " stored, " + (paths.length - stored) + " failed or not sent (" + [...problems].join("; ") + "). Check the login or upload token, release identity and storage limits.");
  }
  return stored;
}
async function uploadMaps(token, release, directory, prefix = "/", request = fetch, options) {
  if (!/^ooops_[0-9a-f]{64}$/.test(token)) {
    throw new Error("The upload token is malformed. Create one under Projects in the dashboard.");
  }
  return sendMaps(release, directory, prefix, async () => ({
    path: "/api/source-maps",
    headers: { Authorization: "Bearer " + token }
  }), request, options);
}

// scripts/app-maps.mjs
function buildRelease(env = process.env) {
  return env.WORKERS_CI_COMMIT_SHA?.slice(0, 7);
}
async function uploadFromMain(directory, prefix, env, request) {
  if (env.WORKERS_CI !== "1" || env.WORKERS_CI_BRANCH !== "main") {
    return;
  }
  if (!env.OOOPS_UPLOAD_TOKEN) {
    console.log("Source maps are not uploaded: OOOPS_UPLOAD_TOKEN is not set.");
    return;
  }
  try {
    const release = buildRelease(env);
    const stored = await uploadMaps(env.OOOPS_UPLOAD_TOKEN, release, directory, prefix, request);
    console.log(`Uploaded ${stored} source maps for release ${release}.`);
  } catch (error) {
    console.warn(`Warning: source maps are missing for this release. ${error.message}`);
  }
}
async function findMaps(directory) {
  const maps = [];
  for (const entry of await readdir2(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (/\.map(?:\.(?:gz|br|zst))?$/.test(entry.name)) {
      maps.push(path);
    } else if (entry.isDirectory()) {
      maps.push(...await findMaps(path));
    }
  }
  return maps;
}
async function publishMaps(directory, { prefix = "/", env = process.env, request = fetch } = {}) {
  await uploadFromMain(directory, prefix, env, request);
  for (const path of await findMaps(directory)) {
    await rm(path);
  }
}
export {
  buildRelease,
  publishMaps,
  uploadMaps
};
