'use strict';
// Send today's reminders from the command line.
// Usage: npm run reminders            (skips if today already ran)
//        npm run reminders -- --force (send again)
require('dotenv').config();
const db = require('../src/db');
const mailer = require('../src/mailer');

(async () => {
  await db.init();
  const result = await mailer.runDaily({ force: process.argv.includes('--force') });
  console.log(JSON.stringify(result, null, 2));
  await db.pool.end();
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
