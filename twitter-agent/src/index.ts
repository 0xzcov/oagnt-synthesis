import cron from 'node-cron';
import { config } from './config.js';
import { runPulse } from './cycles/pulse.js';
import { runDailyBriefing, runWeeklyBriefing } from './cycles/briefing.js';
import { runEngagement } from './cycles/engage.js';
import { pullEngagementMetrics, generateWeeklyAnalysis, sendHourlyDigest } from './cycles/metrics.js';
import { runMondayPredictions, runSundayScorecard } from './cycles/predictions.js';
import { runMentionMonitor } from './cycles/mentions.js';
import { runReplyChainMining } from './cycles/reply-chains.js';
import { pullMutualEngagement } from './cycles/mutual.js';
import { runContrarian } from './cycles/pulse.js';
import { getScheduledEventsNow } from './cycles/calendar.js';
import { isPostingPaused, resumePosting } from './cycles/crisis.js';
import { cleanupCharts } from './charts.js';
import { alertTelegram, startTelegramListener } from './monitoring.js';
import { getDb } from './analysis/snapshots.js';
import { exportDailyBackup } from './voice/history.js';

async function main() {
  console.log('=== oAgent Twitter Bot ===');
  console.log(`Mode: ${config.dryRun ? 'DRY RUN' : 'LIVE'}`);
  console.log(`Venice model: ${config.venice.model}`);
  console.log(`Twitter configured: ${!!config.twitter.appKey}`);
  console.log(`Telegram configured: ${!!config.telegram.botToken}`);
  console.log('');

  // Initialize data directories
  getDb();
  console.log('[init] Data directories ready');

  // Validate config
  if (!config.venice.apiKey) {
    console.error('VENICE_API_KEY is required');
    process.exit(1);
  }

  if (!config.dryRun && !config.twitter.appKey) {
    console.error('Twitter API credentials required in live mode');
    process.exit(1);
  }

  await alertTelegram(`oAgent started (${config.dryRun ? 'DRY RUN' : 'LIVE'})`);

  // Run initial pulse on startup
  console.log('[init] Running initial pulse...');
  await runPulse();

  // PULSE: Every 25 minutes — pull data, detect deltas, maybe tweet
  cron.schedule(`*/${config.pulseCronMinutes} * * * *`, async () => {
    if (isPostingPaused()) {
      console.log('[pulse] Posting paused — skipping');
      return;
    }
    await runPulse();
  });
  console.log(`[cron] Pulse scheduled every ${config.pulseCronMinutes} minutes`);

  // MENTIONS: Every 5 minutes — check for mentions and reply
  cron.schedule('*/5 * * * *', async () => {
    await runMentionMonitor();
  });
  console.log('[cron] Mention monitor every 5 minutes');

  // ENGAGEMENT: Every 15 minutes — check monitored accounts for QT opportunities
  cron.schedule('*/15 * * * *', async () => {
    if (isPostingPaused()) return;
    await runEngagement();
  });
  console.log('[cron] Engagement scheduled every 15 minutes');

  // CALENDAR EVENTS: Every hour — check for scheduled events (predictions, scorecards, visuals)
  cron.schedule('0 * * * *', async () => {
    if (isPostingPaused()) return;

    const events = getScheduledEventsNow();
    for (const event of events) {
      switch (event.type) {
        case 'prediction':
          console.log('[calendar] Running Monday predictions...');
          await runMondayPredictions();
          break;
        case 'scorecard':
          console.log('[calendar] Running Sunday scorecard...');
          await runSundayScorecard();
          break;
        case 'weekly-briefing':
          console.log('[calendar] Running weekly briefing...');
          await runWeeklyBriefing();
          break;
        case 'briefing':
          console.log('[calendar] Running daily briefing...');
          await runDailyBriefing();
          break;
      }
    }
  });
  console.log('[cron] Calendar event check every hour');

  // DAILY BRIEFING: Every day at 18:00 UTC (fallback if calendar doesn't trigger)
  cron.schedule(`0 ${config.dailyBriefingHourUTC} * * *`, async () => {
    if (isPostingPaused()) return;
    await runDailyBriefing();
  });
  console.log(`[cron] Daily briefing at ${config.dailyBriefingHourUTC}:00 UTC`);

  // REPLY CHAIN MINING: Every 30 minutes — mine reply threads of Tier 1 accounts
  cron.schedule('*/30 * * * *', async () => {
    if (isPostingPaused()) return;
    await runReplyChainMining();
  });
  console.log('[cron] Reply chain mining every 30 minutes');

  // CONTRARIAN TAKES: Twice daily (10:00 and 20:00 UTC)
  cron.schedule('0 10,20 * * *', async () => {
    if (isPostingPaused()) return;
    await runContrarian();
  });
  console.log('[cron] Contrarian takes at 10:00 and 20:00 UTC');

  // METRICS: Every 6 hours — pull engagement stats for tweets 48h+ old
  cron.schedule('0 */6 * * *', async () => {
    await pullEngagementMetrics();
    await pullMutualEngagement();
  });
  console.log('[cron] Metrics + mutual engagement pull every 6 hours');

  // WEEKLY ANALYSIS: Every Sunday at 16:00 UTC
  cron.schedule('0 16 * * 0', async () => {
    await generateWeeklyAnalysis();
  });
  console.log('[cron] Weekly analysis Sundays at 16:00 UTC');

  // HOURLY DIGEST: Social stats to Telegram every hour
  cron.schedule('0 * * * *', async () => {
    await sendHourlyDigest();
  });
  console.log('[cron] Hourly social stats digest to Telegram');

  // BACKUP: Daily at 03:00 UTC — export tweet history
  cron.schedule('0 3 * * *', () => {
    const file = exportDailyBackup();
    console.log(`[backup] Tweet history exported to ${file}`);
  });
  console.log('[cron] Daily backup at 03:00 UTC');

  // CLEANUP: Daily at 04:00 UTC — remove old chart files
  cron.schedule('0 4 * * *', () => {
    cleanupCharts();
    console.log('[cleanup] Old charts removed');
  });

  // TELEGRAM COMMAND LISTENER: /socials command
  if (config.telegram.botToken && config.telegram.chatId) {
    startTelegramListener();
    console.log('[cron] Telegram /socials command listener active');
  }

  console.log('\n[oAgent] All cycles scheduled. Running...\n');

  // Graceful shutdown
  const shutdown = async () => {
    console.log('\n[oAgent] Shutting down...');
    await alertTelegram('oAgent shutting down');
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
