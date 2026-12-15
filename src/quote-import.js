// The quotation reader lives in web/import/quote.js (shared with the browser).
const { pathToFileURL } = require('url');
const shared = require('../web/import/quote.js');

let pdfjsPromise = null;
function pdfjs() {
  if (!pdfjsPromise) pdfjsPromise = import(pathToFileURL(require.resolve('pdfjs-dist/legacy/build/pdf.mjs')).href);
  return pdfjsPromise;
}

async function parseQuote(buffer) {
  const { getDocument } = await pdfjs();
  return shared.parseQuote(buffer, getDocument);
}

module.exports = { parseQuote };
