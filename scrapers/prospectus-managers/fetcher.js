import { createTextFetcher } from '../lib.js';

const { fetchText } = createTextFetcher({ headers: { Accept: '*/*' }, timeoutMs: 60 * 1000, delayMs: 400 });

export { fetchText };

export const fetchJson = async (url) => JSON.parse(await fetchText(url));

export const decodeEntities = (text) => text.replaceAll('&amp;', '&').replaceAll('&#039;', "'").replaceAll('&quot;', '"').replaceAll('&nbsp;', ' ').trim();
