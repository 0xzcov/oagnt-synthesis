import 'dotenv/config';
import { TwitterApi } from 'twitter-api-v2';
import { writeFileSync } from 'fs';

async function main() {
  const client = new TwitterApi({
    appKey: process.env.TWITTER_APP_KEY!,
    appSecret: process.env.TWITTER_APP_SECRET!,
  });

  const authLink = await client.generateAuthLink('oob');

  // Save tokens for step 2
  writeFileSync('data/auth-temp.json', JSON.stringify({
    oauth_token: authLink.oauth_token,
    oauth_token_secret: authLink.oauth_token_secret,
  }));

  console.log('\nOpen this URL logged in as @oagnt_ai:\n');
  console.log(authLink.url);
  console.log('\nThen run: npx tsx scripts/auth-step2.ts <PIN>');
}

main().catch(e => { console.error(e.message); process.exit(1); });
