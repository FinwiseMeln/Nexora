// Resolve negations first so that “not over” never matches “over”.
/** @param {string} s */
function boundaries(s) {
  const normalized=s.toLowerCase()
    .replace(/не\s+старше|\b(?:not|no)\s+(?:older than|over)|\bat most|<=/g,'≤')
    .replace(/не\s+моложе|\b(?:not|no)\s+(?:younger than|under)|\bat least|>=/g,'≥')
    .replace(/\b(\d{1,3})\s*(?:лет и старше|(?:years? )?(?:or|and) older)/g,'≥$1')
    .replace(/\b(\d{1,3})\s*(?:лет и младше|(?:years? )?(?:or|and) younger)/g,'≤$1')
    .replace(/старше|\bolder than|\bover\b/g,'>')
    .replace(/моложе|младше|\byounger than|\bunder\b/g,'<')
    .replace(/(?<![а-яё])от(?=\s*\d{1,3}\s*лет)/g,'≥');
  return Array.from(normalized.matchAll(/([≥≤<>])\s*(\d{1,3})\b/g),m=>m[1]+m[2]);
}

/**
 * @param {string} query
 * @param {string} quote
 */
export function matchingBoundary(query,quote) {
  const required=boundaries(query);
  if (!required.length) return true;
  const found=boundaries(quote);
  return required.every(bound=>found.includes(bound));
}
