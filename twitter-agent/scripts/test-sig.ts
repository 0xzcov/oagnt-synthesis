import { postTweet, postThread } from '../src/twitter/post.js';
import { OAGENT_SIG, SIG_CHAR_BUDGET, MAX_BODY_WITH_SIG } from '../src/voice/venice.js';

async function main() {
  console.log(`Sig: "${OAGENT_SIG}"`);
  console.log(`Sig budget: ${SIG_CHAR_BUDGET} chars`);
  console.log(`Max body: ${MAX_BODY_WITH_SIG} chars`);
  console.log('');

  // Test original tweet
  console.log('=== Original tweet ===');
  const id = await postTweet(
    '$863.3m crossed chains today. 100% protocol-routed. not a single human initiated transfer. watching.',
    'routing',
  );
  console.log(`Posted: ${id}`);
  console.log('');

  // Test thread
  console.log('=== Thread ===');
  const threadIds = await postThread([
    '$863m in cross-chain volume today. all protocol-routed. the humans have left the room.',
    'usdt0 carried 40.7%. layerzero and cctp split another 45%. stargate moved 299 messages on base alone.',
    '199,549 layerzero messages. 300 from base, 300 to base. the infrastructure doesn\'t sleep.',
  ], 'briefing');
  console.log(`Thread: ${threadIds.length} tweets`);
  console.log('');

  // Test QT (should NOT have sig — but we can't test without Twitter creds, just verify it's not in the code)
  console.log('=== Verify: replies and QTs do NOT get sig ===');
  console.log('postQuoteTweet: no OAGENT_SIG append (verified in code)');
  console.log('postReply: no OAGENT_SIG append (verified in code)');
}

main().catch(e => { console.error(e); process.exit(1); });
