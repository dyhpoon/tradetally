process.env.SERVERLESS_RUNTIME = 'vercel';

const directUrl = process.env.DATABASE_URL_UNPOOLED;
if (!directUrl) {
  throw new Error('DATABASE_URL_UNPOOLED is required to migrate the deployment database');
}
process.env.DATABASE_URL = directUrl;
const { migrate } = require('../src/utils/migrate');
const { ensurePostExitSchema } = require('../src/utils/ensurePostExitSchema');
const db = require('../src/config/database');

// Vercel has no persistent worker. Only run the trade repairs queued by migrations.
async function runTradeRepairs() {
  const queue = require('../src/utils/jobQueue');
  const types = ['option_reclassification', 'tradingview_side_repair', 'position_repair'];
  let processed = 0;
  while (await queue.processNextJob(types)) processed++;

  // The worker records failures in the queue instead of throwing.
  const { rows: [summary] } = await db.query(`
    SELECT count(*) FILTER (WHERE status <> 'completed') AS incomplete,
           COALESCE(sum((result->>'flagged')::int), 0) AS flagged,
           COALESCE(sum((result->>'waiting')::int), 0) AS waiting,
           COALESCE(sum((result->>'skipped')::int), 0) AS skipped
    FROM job_queue WHERE type = ANY($1)`, [types]);
  if (Number(summary.incomplete)) {
    throw new Error('Trade repairs incomplete. Check job_queue before retrying.');
  }
  console.log('[REPAIR]', JSON.stringify({ processed, ...summary }));
}

(async () => {
  try {
    await migrate();
    await ensurePostExitSchema();
    await runTradeRepairs();
  } finally {
    await db.pool.end();
  }
})().catch((error) => {
  console.error('Deployment database migration failed:', error.message);
  process.exitCode = 1;
});
