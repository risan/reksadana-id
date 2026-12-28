interface UploadOptions {
  request?: typeof fetch;
  /** Milliseconds between two tries. */
  retryDelay?: number;
  /** Milliseconds for the whole upload. */
  timeLimit?: number;
}

/**
 * Uploads the source maps in `directory` with an upload token, and returns how many. Throws when any is missing at the
 * end. `prefix` is the path of the directory on the site. Call `deleteMaps` afterwards, so they never become public.
 */
export function uploadMaps(
  token: string,
  release: string,
  directory: string,
  prefix?: string,
  options?: UploadOptions,
): Promise<number>;

/** Deletes the source maps in `directory`, and their compressed copies. */
export function deleteMaps(directory: string): Promise<void>;

/** The release to give to `init` in Cloudflare Workers Builds: the first 7 characters of the commit. */
export function buildRelease(env?: Record<string, string | undefined>): string | undefined;

/**
 * For Cloudflare Workers Builds: uploads the source maps in a build of `main` with the secret PAGEPATROL_UPLOAD_TOKEN, and
 * deletes them from `directory` in every build.
 */
export function publishMaps(
  directory: string,
  options?: UploadOptions & { prefix?: string; env?: Record<string, string | undefined> },
): Promise<void>;
