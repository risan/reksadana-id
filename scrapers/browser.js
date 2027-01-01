// A browser-like HTTP client: TLS, HTTP/2 and the standard headers come from a real Chrome profile, and
// cookies stay in memory for the whole run. Replacing `fetch` keeps every scraper and test on the same API.
const withoutUserAgent = (headers) => {
  const entries =
    headers instanceof Headers ? [...headers] : Array.isArray(headers) ? headers : Object.entries(headers);

  return Object.fromEntries(entries.filter(([name]) => name.toLowerCase() !== 'user-agent'));
};

// Impit asks this jar for cookies, so a warm-up page and the request that follows share the same session.
class CookieJar {
  cookies = [];

  async setCookie(cookie, url) {
    const [pair, ...attributes] = cookie.split(';');
    const separator = pair.indexOf('=');

    if (separator === -1) {
      return;
    }

    const name = pair.slice(0, separator).trim();
    const value = pair.slice(separator + 1).trim();
    const host = new URL(url).hostname;
    const attribute = (key) => {
      const part = attributes.find((item) => item.trim().toLowerCase().startsWith(`${key}=`));

      return part?.split('=').slice(1).join('=').trim();
    };
    const domain = (attribute('domain') ?? host).replace(/^\./, '').toLowerCase();
    const path = attribute('path') ?? '/';
    const maxAge = attribute('max-age');
    const expires = attribute('expires');
    const expired =
      maxAge !== undefined ? Number(maxAge) <= 0 : expires !== undefined && Date.parse(expires) <= Date.now();

    this.cookies = this.cookies.filter(
      (entry) => !(entry.domain === domain && entry.path === path && entry.name === name),
    );

    if (!expired) {
      this.cookies.push({
        name,
        value,
        domain,
        path,
        secure: attributes.some((part) => part.trim().toLowerCase() === 'secure'),
      });
    }
  }

  async getCookieString(url) {
    const { hostname, pathname, protocol } = new URL(url);

    return this.cookies
      .filter(
        (entry) =>
          (hostname === entry.domain || hostname.endsWith(`.${entry.domain}`)) &&
          pathname.startsWith(entry.path) &&
          (!entry.secure || protocol === 'https:'),
      )
      .map((entry) => `${entry.name}=${entry.value}`)
      .join('; ');
  }
}

let client;

// A test can replace fetch before a scraper starts (with a data: preload). Only replace Node's own fetch,
// and do not load the native addon when the scraper runs in a folder where it is not installed.
const isNodeFetch = (fn) =>
  typeof fn === 'function' && Function.prototype.toString.call(fn).includes('internal/deps/undici');

if (isNodeFetch(globalThis.fetch)) {
  // The CommonJS entry point carries every error class; some are not visible as named exports.
  const impit = await import('impit');
  const { Browser, Impit, RequestError } = impit.default ?? impit;

  // The impit profile calls itself Chrome 157, newer than the stable browser and with a "Not-A.Brand"
  // client hint that real Chrome does not send. The standard header set of a current stable Chrome avoids
  // sites that reject an unknown version; request-specific headers still override these.
  const defaultHeaders = {
    Accept:
      'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7',
    'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
    'Sec-Ch-Ua': '"Chromium";v="154", "Google Chrome";v="154", "Not A(Brand";v="99"',
    'Sec-Ch-Ua-Mobile': '?0',
    'Sec-Ch-Ua-Platform': '"macOS"',
    'User-Agent':
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Safari/537.36',
  };

  const getClient = () => {
    client ??= new Impit({
      browser: Browser.Chrome,
      cookieJar: new CookieJar(),
      headers: defaultHeaders,
      timeout: 90_000,
    });

    return client;
  };

  globalThis.fetch = async (resource, init = {}) => {
    const headers = init?.headers;

    try {
      return await getClient().fetch(resource, headers ? { ...init, headers: withoutUserAgent(headers) } : init);
    } catch (error) {
      // Native fetch throws a TypeError("fetch failed") when no HTTP answer came back; keep that contract.
      if (error instanceof RequestError) {
        throw new TypeError('fetch failed', { cause: error });
      }

      throw error;
    }
  };
}
