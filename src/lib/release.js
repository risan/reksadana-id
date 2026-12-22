// The page sends this with an error and the build uploads source maps under it. They must be equal, or stacks stay minified.
export function commitRelease(env = process.env) {
  return env.WORKERS_CI_COMMIT_SHA?.slice(0, 7);
}
