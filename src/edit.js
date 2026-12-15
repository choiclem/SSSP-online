// The edit rules live in web/edit.js (shared with the browser).
const store = require('./store');
const shared = require('../web/edit.js');

function applyEdit(target, id, fieldPath, value) {
  const item = shared.applyEdit(target, store.readItem(target, id), fieldPath, value);
  store.writeItem(target, id, item);
  return item;
}

module.exports = { applyEdit };
