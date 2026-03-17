/**
 * OAuth 1.0a PIN-based auth flow for @oagnt_ai
 *
 * Usage: npx tsx scripts/auth-pin.ts
 *
 * 1. Opens an authorization URL
 * 2. You log in as @oagnt_ai and click "Authorize"
 * 3. Enter the PIN code
 * 4. Outputs the Access Token + Access Token Secret for .env
 */

import 'dotenv/config';
import { TwitterApi } from 'twitter-api-v2';
import * as readline from 'readline';

const CONSUMER_KEY = process.env.TWITTER_APP_KEY;
const CONSUMER_SECRET = process.env.TWITTER_APP_SECRET;

if (!CONSUMER_KEY || !CONSUMER_SECRET) {
  console.error('Set TWITTER_APP_KEY and TWITTER_APP_SECRET in .env first');
  process.exit(1);
}

async function main() {
  const client = new TwitterApi({
    appKey: CONSUMER_KEY,
    appSecret: CONSUMER_SECRET,
  });

  // Step 1: Get request token + auth URL
  const authLink = await client.generateAuthLink('oob'); // 'oob' = PIN-based (out-of-band)

  console.log('\n=== Twitter OAuth 1.0a PIN Flow ===\n');
  console.log('1. Open this URL in a browser where you are logged into @oagnt_ai:\n');
  console.log(`   ${authLink.url}\n`);
  console.log('2. Click "Authorize app"');
  console.log('3. Copy the PIN code shown\n');

  // Step 2: Get PIN from user (or CLI arg)
  let pin = process.argv[2];
  if (!pin) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    pin = await new Promise<string>((resolve) => {
      rl.question('Enter PIN: ', (answer) => {
        rl.close();
        resolve(answer.trim());
      });
    });
  }

  // Step 3: Exchange PIN for access tokens
  const loginClient = new TwitterApi({
    appKey: CONSUMER_KEY,
    appSecret: CONSUMER_SECRET,
    accessToken: authLink.oauth_token,
    accessSecret: authLink.oauth_token_secret,
  });

  const { accessToken, accessSecret, screenName, userId } = await loginClient.login(pin);

  console.log(`\n=== Success! Authorized as @${screenName} (ID: ${userId}) ===\n`);
  console.log('Add these to your .env:\n');
  console.log(`TWITTER_ACCESS_TOKEN=${accessToken}`);
  console.log(`TWITTER_ACCESS_SECRET=${accessSecret}`);
  console.log('');
}

main().catch((err) => {
  console.error('Auth failed:', err.message || err);
  process.exit(1);
});
