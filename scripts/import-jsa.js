#!/usr/bin/env node
// Usage: node scripts/import-jsa.js "<file.docx>" ["<file2.docx>" ...] [--force]
// Converts Argus JSA Word files to data/jsa/<id>.json. Existing files are kept
// unless --force is given.
const fs = require('fs');
const path = require('path');
const { parseJsaDocx } = require('../src/jsa-import');

const args = process.argv.slice(2);
const force = args.includes('--force');
const files = args.filter((a) => a !== '--force');
if (!files.length) {
  console.log('Usage: node scripts/import-jsa.js <file.docx> [...] [--force]');
  process.exit(1);
}

const outDir = path.join(__dirname, '..', 'data', 'jsa');
fs.mkdirSync(outDir, { recursive: true });

(async () => {
  for (const file of files) {
    const name = path.basename(file);
    if (name.startsWith('~$')) continue;
    try {
      const { jsa, warnings } = await parseJsaDocx(fs.readFileSync(file), name);
      const out = path.join(outDir, jsa.id + '.json');
      if (fs.existsSync(out) && !force) {
        console.log(`SKIP  ${name} -> ${jsa.id}.json already exists (use --force)`);
        continue;
      }
      fs.writeFileSync(out, JSON.stringify(jsa, null, 2) + '\n');
      const ok = warnings.length ? 'WARN' : 'OK  ';
      console.log(`${ok}  ${name} -> ${jsa.id}.json  (${jsa.steps.length} steps, ${jsa.permits.length} permits, ${jsa.ppe.length} PPE, ${jsa.ppeNotes.length} notes)${warnings.length ? '  ' + warnings.join('; ') : ''}`);
    } catch (e) {
      console.log(`FAIL  ${name}: ${e.message}`);
    }
  }
})();
