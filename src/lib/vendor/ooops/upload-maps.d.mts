type Request = (url: string, init: RequestInit) => Promise<Response>;

/** The release to give to `init`: the first 7 characters of the commit in Cloudflare Workers Builds, otherwise undefined. */
export function buildRelease(env?: Record<string, string | undefined>): string | undefined;

/**
 * Uploads the source maps in a Cloudflare Workers Builds run of `main` with the secret OOOPS_UPLOAD_TOKEN, and deletes
 * them from `directory` in every build. `prefix` is the path of the directory on the site.
 */
export function publishMaps(
  directory: string,
  options?: { prefix?: string; env?: Record<string, string | undefined>; request?: Request },
): Promise<void>;

/** Uploads the source maps with a token. Throws when any is missing at the end. */
export function uploadMaps(
  token: string,
  release: string,
  directory: string,
  prefix?: string,
  request?: Request,
  options?: { retryDelay?: number; timeLimit?: number },
): Promise<number>;
