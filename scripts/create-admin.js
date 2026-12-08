'use strict';
// Create or reset an Admin plus (lockout recovery).
// Usage: DATABASE_URL=... node scripts/create-admin.js you@company.com "Your Name" 'NewPass123'
require('dotenv').config();
const db = require('../src/db');

(async () => {
  const [email, name, password] = process.argv.slice(2);
  if (!email || !name || !password || password.length < 8) {
    console.error('Usage: node scripts/create-admin.js <email> "<name>" <password (8+ chars)>');
    process.exit(1);
  }
  await db.init();
  await db.upsertAdmin(email, name, password, { mustChange: false });
  console.log(`Admin plus ready: ${email.toLowerCase()}`);
  await db.pool.end();
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
