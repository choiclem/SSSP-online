// The JSA Word reader lives in web/import/jsa-docx.js (shared with the browser).
const JSZip = require('jszip');
const { DOMParser } = require('@xmldom/xmldom');
const shared = require('../web/import/jsa-docx.js');

const parseJsaDocx = (buffer, filename = '') => shared.parseJsaDocx(buffer, filename, { JSZip, DOMParser });

module.exports = { parseJsaDocx, slugify: shared.slugify };
