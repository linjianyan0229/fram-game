import type { LeaderboardEntry, LeaderboardResponse } from '../../shared/protocol';
import type { DbExecutor, PlayerRow } from './db';
import { ApiError, pirateStageAt } from './domain';

type Kind = 'coins' | 'level' | 'survival';
interface RankedRow extends PlayerRow { rank: number; score: number; survival_seconds: number; }
interface ResultRow { total: number; entries: RankedRow[]; me_rank: number | null; me_score: number | null; difference: number | null; }

export async function readLeaderboard(db: DbExecutor, playerId: string, kind: Kind, query: { page?: string; tab?: string }, now: number): Promise<LeaderboardResponse> {
  const page = Number(query.page ?? 1);
  if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger((page - 1) * 50)) throw new ApiError(400, 'INVALID_PAGE', 'page must be a positive safe integer');
  const tab = query.tab === 'total' || query.tab === 'best' ? query.tab : 'current';
  const live = kind === 'survival' && tab !== 'best';
  const survival = "FLOOR(GREATEST(0::bigint, COALESCE(island_fallen_at, $1::bigint) - island_founded_at)::numeric / 1000)::bigint";
  const survivalScore = tab === 'best' ? `GREATEST(best_survival_seconds, ${survival})` : survival;
  const score = kind === 'coins' ? (tab === 'total' ? 'total_earned' : 'coins') : kind === 'level' ? '(level::bigint * 100000 + xp)' : survivalScore;
  // Keep score compatible with the existing protocol, but rank levels lexicographically.
  const order = kind === 'coins'
    ? (tab === 'total' ? 'total_earned DESC, coins DESC' : 'coins DESC, total_earned DESC')
    : kind === 'level' ? 'level DESC, xp DESC' : 'survival_seconds DESC, pirates_defeated DESC';
  const result = await db.query<ResultRow>(`
    WITH eligible AS (
      SELECT id, nickname, level, xp, coins, total_earned, islands_owned, max_island_tier,
        pirates_defeated, island_founded_at, island_fallen_at, created_at,
        (${score})::bigint AS score, (${survivalScore})::bigint AS survival_seconds
      FROM players ${live ? 'WHERE island_fallen_at IS NULL' : ''}
    ), ranked AS (
      SELECT *, ROW_NUMBER() OVER (ORDER BY ${order}, created_at ASC, id ASC) AS rank,
        LAG(score) OVER (ORDER BY ${order}, created_at ASC, id ASC) AS previous_score
      FROM eligible
    ), current_page AS (
      SELECT * FROM ranked ORDER BY rank LIMIT 50 OFFSET $2::bigint
    ), mine AS (SELECT * FROM ranked WHERE id = $3)
    SELECT (SELECT COUNT(*) FROM eligible) AS total,
      COALESCE((SELECT jsonb_agg(to_jsonb(current_page) ORDER BY rank) FROM current_page), '[]'::jsonb) AS entries,
      mine.rank AS me_rank, mine.score AS me_score,
      CASE WHEN mine.previous_score IS NULL THEN 0 ELSE GREATEST(0, mine.previous_score - mine.score) END::bigint AS difference
    FROM (VALUES (1)) AS singleton(n) LEFT JOIN mine ON TRUE
  `, [now, (page - 1) * 50, playerId]);
  const row = result.rows[0];
  const entries: LeaderboardEntry[] = row.entries.map((entry) => {
    const base = { rank: entry.rank, playerId: entry.id, nickname: entry.nickname, level: entry.level, islandsOwned: entry.islands_owned };
    if (kind === 'coins') return { ...base, coins: entry.coins, totalEarned: entry.total_earned };
    if (kind === 'level') return { ...base, xp: entry.xp, maxIslandTier: entry.max_island_tier, piratesDefeated: entry.pirates_defeated };
    return { ...base, survivalSeconds: entry.survival_seconds, pirateStage: pirateStageAt(Math.max(0, (entry.island_fallen_at ?? now) - entry.island_founded_at)), piratesDefeated: entry.pirates_defeated };
  });
  return { ...(kind === 'level' ? {} : { tab }), page, pageSize: 50, total: row.total, entries, me: row.me_rank === null ? null : { rank: row.me_rank, score: row.me_score!, differenceToPrevious: row.difference! } };
}
