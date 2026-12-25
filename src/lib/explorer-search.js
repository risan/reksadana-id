import Fuse from 'fuse.js';
import { searchTerms } from './explorer.js';

// Every word must be in the fund's names, ID or manager. When no fund has them all, words with typing mistakes count too.
// An ID must be typed right: a similar number is another fund.
export function createFundSearch(funds) {
  let index;

  return (query) => {
    const terms = searchTerms(query);

    if (terms.length === 0) {
      return funds;
    }

    const exact = funds.filter((fund) => terms.every((term) => fund.search.includes(term)));

    if (exact.length > 0) {
      return exact;
    }

    index ??= new Fuse(funds, { keys: ['names', 'manager'], threshold: 0.28, ignoreLocation: true });

    const matches = terms.map((term) => ({ term, similar: new Set(index.search(term).map(({ item }) => item)) }));

    return funds.filter((fund) =>
      matches.every(({ term, similar }) => fund.search.includes(term) || similar.has(fund)),
    );
  };
}

// The fund whose whole ID is the search comes first; else a list that is cut off can miss it.
export function exactIdFirst(funds, query) {
  const id = query.trim().toLowerCase();
  const isExact = (fund) => fund.id.toLowerCase() === id;

  return [...funds.filter(isExact), ...funds.filter((fund) => !isExact(fund))];
}

// The text in pieces, so that the page can mark the ones that match the search.
export function highlightParts(text, terms) {
  if (terms.length === 0) {
    return [{ text, isMatch: false }];
  }

  const pattern = new RegExp(`(${terms.map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi');

  return text
    .split(pattern)
    .map((part, index) => ({ text: part, isMatch: index % 2 === 1 }))
    .filter((part) => part.text !== '');
}
