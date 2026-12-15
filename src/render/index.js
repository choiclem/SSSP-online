// Node side of the document builder: the templates and the form → sections
// logic live in web/render (shared with the browser). This file feeds them
// the data from the files in data/.
const fs = require('fs');
const path = require('path');
const store = require('../store');
const shared = require('../../web/render/context.js');
const { ORANGE } = require('../layout');

const CSS_FILE = path.join(__dirname, '../../web/render/document.css');
const CSS = () => fs.readFileSync(CSS_FILE, 'utf8');

const source = () => ({
  settings: store.getSettings(),
  managers: store.listManagers(),
  technician: (id) => store.getOne('technicians', id),
  jsa: (id) => store.getOne('jsa', id),
  sigUri: store.signatureUri,
  assetUri: store.assetUri,
});

const buildContext = (rawState) => shared.buildContext(source(), rawState);

function docHead(extraCss = '') {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>:root{--orange:${ORANGE}}\n${CSS()}\n${extraCss}</style></head>`;
}

function printHtml(section) {
  return `${docHead()}<body>${section.html}</body></html>`;
}

module.exports = {
  buildContext,
  buildSections: shared.buildSections,
  fillContents: shared.fillContents,
  defaultState: shared.defaultState,
  printHtml,
};
