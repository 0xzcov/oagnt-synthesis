import 'dotenv/config';
import { TwitterApi } from 'twitter-api-v2';
import { readFileSync } from 'fs';

async function main() {
  const pin = process.argv[2];
  if (!pin) { console.error('Usage: npx tsx scripts/auth-step2.ts <PIN>'); process.exit(1); }

  const { oauth_token, oauth_token_secret } = JSON.parse(readFileSync('data/auth-temp.json', 'utf-8'));

  const client = new TwitterApi({
    appKey: process.env.TWITTER_APP_KEY!,
    appSecret: process.env.TWITTER_APP_SECRET!,
    accessToken: oauth_token,
    accessSecret: oauth_token_secret,
  });

  const { accessToken, accessSecret, screenName, userId } = await client.login(pin);

  console.log(`\nAuthorized as @${screenName} (ID: ${userId})\n`);
  console.log(`TWITTER_ACCESS_TOKEN=${accessToken}`);
  console.log(`TWITTER_ACCESS_SECRET=${accessSecret}`);
}

main().catch(e => { console.error('Failed:', e.message); process.exit(1); });
