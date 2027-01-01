/**
 * The public leaderboard: top captains by plunder. Readable by everyone, signed in or not. Only names and numbers.
 * Works in the browser (default client) or on the server (pass the client from lib/supabase/server.ts).
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { getBrowserClient } from './supabase/client';

export interface LeaderboardRow {
  rank: number;
  captainName: string;
  plunder: number;
  shipsSunk: number;
  digs: number;
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : Number(v) || 0);

/** The top `limit` (1..100) captains. An empty list in local-only mode or when Supabase cannot be reached. */
export async function getLeaderboard(limit = 20, client: SupabaseClient | null = getBrowserClient()): Promise<LeaderboardRow[]> {
  if (!client) return [];
  const n = Math.max(1, Math.min(100, Math.floor(limit)));
  try {
    const { data, error } = await client.rpc('pirates_leaderboard', { p_limit: n });
    if (error || !Array.isArray(data)) return [];
    return (data as unknown[]).flatMap((r) => {
      if (!r || typeof r !== 'object') return [];
      const o = r as Record<string, unknown>;
      return [{ rank: num(o.rank), captainName: String(o.captain_name ?? ''), plunder: num(o.plunder), shipsSunk: num(o.ships_sunk), digs: num(o.digs) }];
    });
  } catch {
    return [];
  }
}
