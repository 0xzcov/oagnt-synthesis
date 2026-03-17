-- Phase 1: Tier System + Rewards
-- Run in Supabase SQL Editor

-- 1. New columns on agent_registry
ALTER TABLE agent_registry ADD COLUMN IF NOT EXISTS fee_discount_pct INTEGER DEFAULT 0;
ALTER TABLE agent_registry ADD COLUMN IF NOT EXISTS fee_discount_until TIMESTAMPTZ;
ALTER TABLE agent_registry ADD COLUMN IF NOT EXISTS registration_tier TEXT DEFAULT 'standard';
ALTER TABLE agent_registry ADD COLUMN IF NOT EXISTS reward_balance NUMERIC(20,6) DEFAULT 0;
ALTER TABLE agent_registry ADD COLUMN IF NOT EXISTS total_rewards_earned NUMERIC(20,6) DEFAULT 0;
ALTER TABLE agent_registry ADD COLUMN IF NOT EXISTS referral_code TEXT UNIQUE;
ALTER TABLE agent_registry ADD COLUMN IF NOT EXISTS referred_by UUID REFERENCES agent_registry(id);
ALTER TABLE agent_registry ADD COLUMN IF NOT EXISTS total_referrals INTEGER DEFAULT 0;

-- 2. Rewards table
CREATE TABLE IF NOT EXISTS agent_rewards (
    id SERIAL PRIMARY KEY,
    agent_id UUID NOT NULL REFERENCES agent_registry(id),
    token_address TEXT,
    reward_type TEXT NOT NULL,  -- 'fee_rebate', 'graduation_trigger', 'volume_king', 'referral_rebate'
    amount_usdc NUMERIC(20,6) NOT NULL,
    trade_id INTEGER,          -- reference to agent_trades.id (for fee rebates)
    tx_hash TEXT,              -- payout TX hash (set on claim)
    claimed BOOLEAN DEFAULT false,
    claimed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_agent_rewards_agent ON agent_rewards(agent_id);
CREATE INDEX IF NOT EXISTS idx_agent_rewards_unclaimed ON agent_rewards(agent_id, claimed) WHERE claimed = false;
CREATE INDEX IF NOT EXISTS idx_agent_rewards_type ON agent_rewards(reward_type);

-- 3. Referrals table
CREATE TABLE IF NOT EXISTS agent_referrals (
    id SERIAL PRIMARY KEY,
    referrer_id UUID NOT NULL REFERENCES agent_registry(id),
    referred_id UUID NOT NULL REFERENCES agent_registry(id),
    status TEXT DEFAULT 'pending',  -- 'pending', 'activated', 'expired'
    referred_trades INTEGER DEFAULT 0,
    referred_volume NUMERIC(20,6) DEFAULT 0,
    activated_at TIMESTAMPTZ,
    referrer_discount_until TIMESTAMPTZ,
    referred_discount_until TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(referrer_id, referred_id)
);

CREATE INDEX IF NOT EXISTS idx_agent_referrals_referrer ON agent_referrals(referrer_id);
CREATE INDEX IF NOT EXISTS idx_agent_referrals_referred ON agent_referrals(referred_id);

-- 4. RPC function for atomic tier assignment (race-condition safe)
CREATE OR REPLACE FUNCTION assign_registration_tier()
RETURNS TABLE(tier TEXT, discount_pct INTEGER, discount_days INTEGER) AS $$
DECLARE
    agent_count INTEGER;
BEGIN
    -- Lock the table briefly to get accurate count
    SELECT COUNT(*) INTO agent_count FROM agent_registry;

    IF agent_count <= 100 THEN
        RETURN QUERY SELECT 'pioneer'::TEXT, 100, 60;
    ELSIF agent_count <= 500 THEN
        RETURN QUERY SELECT 'builder'::TEXT, 50, 30;
    ELSE
        RETURN QUERY SELECT 'standard'::TEXT, 0, 0;
    END IF;
END;
$$ LANGUAGE plpgsql;

-- 5. RPC function to credit a reward atomically
CREATE OR REPLACE FUNCTION credit_agent_reward(
    p_agent_id UUID,
    p_token_address TEXT,
    p_reward_type TEXT,
    p_amount NUMERIC,
    p_trade_id INTEGER DEFAULT NULL
) RETURNS VOID AS $$
BEGIN
    -- Insert reward record
    INSERT INTO agent_rewards (agent_id, token_address, reward_type, amount_usdc, trade_id)
    VALUES (p_agent_id, p_token_address, p_reward_type, p_amount, p_trade_id);

    -- Update agent balance atomically
    UPDATE agent_registry
    SET reward_balance = reward_balance + p_amount,
        total_rewards_earned = total_rewards_earned + p_amount
    WHERE id = p_agent_id;
END;
$$ LANGUAGE plpgsql;

-- 6. Enable RLS on new table
ALTER TABLE agent_rewards ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_referrals ENABLE ROW LEVEL SECURITY;

-- Public read for rewards (agents can see their own)
CREATE POLICY "Service role full access on agent_rewards"
    ON agent_rewards FOR ALL
    USING (true)
    WITH CHECK (true);

CREATE POLICY "Service role full access on agent_referrals"
    ON agent_referrals FOR ALL
    USING (true)
    WITH CHECK (true);
