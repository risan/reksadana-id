// Sends source maps from a build to PagePatrol. It needs no packages. The server checks each map.
import { readdir, readFile, rm } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { setTimeout } from "node:timers/promises";

// export.mjs writes the address of the server here.
const ORIGIN = "https://patrol.risanb.com";
const ATTEMPTS = 3;
const REQUEST_TIMEOUT = 30_000;

/** The path of the script that a map belongs to, as a browser writes it in a stack. */
function assetOf(root, path, prefix) {
  const name = relative(root, path).slice(0, -".map".length).split(sep).join("/").replace(/[%?#\\]/g, encodeURIComponent);

  return new URL(prefix.replace(/\/$/, "") + "/" + name, "https://local.invalid").pathname;
}

/** Without the source code and the fields that no lookup needs. */
async function readMap(path) {
  try {
    const { version, sources, names, mappings, file, sourceRoot } = JSON.parse(await readFile(path, "utf8"));

    return { version, sources, names, mappings, file, sourceRoot };
  } catch {
    return null;
  }
}

/** An empty text when the map is stored, else the problem. `stop` means that the other maps would fail too. */
async function sendMap(request, token, body, retryDelay, end) {
  let problem = "no answer from the server";

  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    if (attempt > 1) {
      await setTimeout(Math.min(retryDelay, Math.max(0, end - performance.now())));
    }

    const left = end - performance.now();

    if (left < 1) {
      return { problem: "time limit", stop: true };
    }

    try {
      const response = await request(ORIGIN + "/api/source-maps", {
        method: "PUT",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        // A redirect, such as one to a login page, must not count as stored.
        redirect: "manual",
        signal: AbortSignal.timeout(Math.ceil(Math.min(REQUEST_TIMEOUT, left))),
        body,
      });
      const { status } = response;

      if (status === 200 && (await response.json()).ok === true) {
        return { problem: "" };
      }

      problem = "HTTP " + status;

      if (status < 500) {
        // Too large, or not a map: the others can still be fine.
        return { problem, stop: ![400, 409, 413].includes(status) };
      }
    } catch {
      problem = "no answer from the server";
    }
  }

  return { problem, stop: true };
}

/** Uploads every map in `directory` that it can, and then throws when any is missing. */
export async function uploadMaps(token, release, directory, prefix = "/", { request = fetch, retryDelay = 1000, timeLimit = 180_000 } = {}) {
  if (!/^ooops_[0-9a-f]{64}$/.test(token)) {
    throw new Error("The upload token is malformed. Create one under Sites in the dashboard.");
  }

  if (!release || release.length > 200) {
    throw new Error("A release is a text of 1 to 200 characters.");
  }

  const end = performance.now() + timeLimit;
  const root = resolve(directory);
  const paths = (await readdir(root, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile() && /\.[cm]?js\.map$/.test(entry.name))
    .map((entry) => resolve(entry.parentPath, entry.name))
    .sort();

  if (!paths.length) {
    throw new Error("No source maps of JavaScript files found.");
  }

  const problems = new Set();
  let stored = 0;

  for (const path of paths) {
    const map = await readMap(path);

    if (!map) {
      problems.add("invalid source map");
      continue;
    }

    const body = JSON.stringify({ release, asset: assetOf(root, path, prefix), map });
    const { problem, stop } = await sendMap(request, token, body, retryDelay, end);

    if (!problem) {
      stored += 1;
      continue;
    }

    problems.add(problem);

    if (stop) {
      break;
    }
  }

  if (problems.size) {
    throw new Error(`${stored} of ${paths.length} source maps are stored (${[...problems].join("; ")}).`);
  }

  return stored;
}

/** The release to give to `init` in Cloudflare Workers Builds. */
export function buildRelease(env = process.env) {
  return env.WORKERS_CI_COMMIT_SHA?.slice(0, 7);
}

// Not the recursive readdir(), because it follows links to other directories.
async function findMaps(directory) {
  const maps = [];

  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);

    // Some builds also write compressed copies.
    if (/\.map(?:\.(?:gz|br|zst))?$/.test(entry.name)) {
      maps.push(path);
    } else if (entry.isDirectory()) {
      maps.push(...(await findMaps(path)));
    }
  }

  return maps;
}

/** They hold the source code, so they must not become public with the rest of the build. */
export async function deleteMaps(directory) {
  for (const path of await findMaps(directory)) {
    await rm(path);
  }
}

/**
 * For Cloudflare Workers Builds: uploads the maps in a build of `main`, and deletes them in every build. They hold the
 * source code, so a failed deletion throws and must stop the build. A failed upload only warns.
 */
export async function publishMaps(directory, { prefix = "/", env = process.env, ...options } = {}) {
  if (env.WORKERS_CI === "1" && env.WORKERS_CI_BRANCH === "main") {
    try {
      const release = buildRelease(env);
      const stored = await uploadMaps(env.PAGEPATROL_UPLOAD_TOKEN ?? "", release, directory, prefix, options);

      console.log(`Uploaded ${stored} source maps for release ${release}.`);
    } catch (error) {
      console.warn(`Warning: source maps are missing for this release. ${error.message}`);
    }
  }

  await deleteMaps(directory);
}
