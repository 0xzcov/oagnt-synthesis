const APPROVED_HASHTAGS = ['LayerZero', 'omnichain', 'crosschain', 'DeFi', 'onchain', 'Base'];

let lastUsedTag: string | null = null;

export function addHashtags(tweet: string, followerCount: number): string {
  // No hashtags after 2K followers
  if (followerCount > 2000) return tweet;

  // Select 1-2 relevant hashtags based on content
  const tags = selectRelevantHashtags(tweet);
  if (tags.length === 0) return tweet;

  const withTags = `${tweet}\n\n${tags.map(t => `#${t}`).join(' ')}`;

  // Only add if fits in 280
  return withTags.length <= 280 ? withTags : tweet;
}

function selectRelevantHashtags(tweet: string): string[] {
  const text = tweet.toLowerCase();
  const candidates: string[] = [];

  if (text.includes('layerzero') || text.includes('lz') || text.includes('oapp')) {
    candidates.push('LayerZero');
  }
  if (text.includes('omnichain') || text.includes('cross-chain') || text.includes('multi-chain')) {
    candidates.push('omnichain');
  }
  if (text.includes('bridge') || text.includes('protocol-routed')) {
    candidates.push('crosschain');
  }
  if (text.includes('defi') || text.includes('tvl') || text.includes('liquidity')) {
    candidates.push('DeFi');
  }
  if (text.includes('on-chain') || text.includes('onchain') || text.includes('deploy')) {
    candidates.push('onchain');
  }
  if (text.includes('base')) {
    candidates.push('Base');
  }

  // Default if no specific match
  if (candidates.length === 0) {
    candidates.push('omnichain');
  }

  // Don't repeat same hashtag as last tweet
  const filtered = candidates.filter(t => t !== lastUsedTag);
  const selected = filtered.length > 0 ? filtered : candidates;

  // Max 2, avoid repeating last used
  const result = selected.slice(0, 2);
  lastUsedTag = result[0] || null;

  return result;
}
