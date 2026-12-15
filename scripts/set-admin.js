// Create an admin account, or make an existing account admin with a new password.
//   node scripts/set-admin.js <id> <password>
const auth = require('../src/auth');

const [id, password] = process.argv.slice(2);
if (!id || !password) {
  console.error('Usage: node scripts/set-admin.js <id> <password>');
  process.exit(1);
}
try {
  auth.createUser(id, password, 'admin');
  console.log(`Admin account created: ${auth.normId(id)}`);
} catch (e) {
  if (e.status !== 409) throw e;
  auth.setPassword(id, password);
  auth.setRole(id, 'admin');
  console.log(`${auth.normId(id)} is now an admin (password changed).`);
}
