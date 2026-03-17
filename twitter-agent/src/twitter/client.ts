import { TwitterApi } from 'twitter-api-v2';
import { config } from '../config.js';

let client: TwitterApi | null = null;

export function getTwitterClient(): TwitterApi {
  if (!client) {
    if (!config.twitter.appKey || !config.twitter.accessToken) {
      throw new Error('Twitter API credentials not configured');
    }
    client = new TwitterApi({
      appKey: config.twitter.appKey,
      appSecret: config.twitter.appSecret,
      accessToken: config.twitter.accessToken,
      accessSecret: config.twitter.accessSecret,
    });
  }
  return client;
}

export function getReadOnlyClient() {
  return getTwitterClient().readOnly;
}
