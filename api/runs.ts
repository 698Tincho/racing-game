// POST /api/runs: the game starts a qualifying run.
//
//   {"track":"lider-7","device":"<uuid>"}  →  {"run":"<uuid>"}
//
// The answer is a one-time ticket. POST /api/laps only takes a lap with an unused ticket that's
// old enough for the whole run (minRunMs in _rules.ts), so a made-up lap has to wait as long as
// driving it would. One address can hold only a few open tickets at once, so asking for many in
// parallel doesn't get round the wait, and can only ask for so many every few minutes.

import { hasDatabase, oneAtATime, query } from './_db.js'
import { addressHash, json } from './_board.js'
import { isDeviceId, trackRules } from './_rules.js'

const MAX_BYTES = 500
/** Unused tickets one address may hold. */
const OPEN_RUNS_PER_ADDRESS = 3
/** Tickets one address may ask for: a restart every ten seconds, more than anyone playing needs. */
const RUNS_PER_WINDOW = 60
const WINDOW = '10 minutes'

export async function POST(request: Request) {
  if (!hasDatabase()) return json(503, { error: 'The leaderboard is offline' })
  const text = await request.text()
  if (text.length > MAX_BYTES) return json(413, { error: 'Too large' })
  let body: { track?: unknown; device?: unknown }
  try {
    body = JSON.parse(text)
  } catch {
    return json(400, { error: 'Not JSON' })
  }
  if (!trackRules(body.track)) return json(400, { error: 'Unknown track' })
  if (!isDeviceId(body.device)) return json(400, { error: 'Bad device id' })

  try {
    const ip = addressHash(request)
    await query(`delete from runs where started_at < now() - interval '1 day'`)
    const id = await oneAtATime(ip, async (query) => {
      const [{ count }] = await query<{ count: number }>(
        `select count(*)::int as count from runs where ip_hash = $1 and started_at > now() - $2::interval`,
        [ip, WINDOW],
      )
      if (count >= RUNS_PER_WINDOW) return null
      // Retire the oldest open ones to make room, so a player who restarts a lot can carry on.
      await query(
        `update runs set used_at = now()
          where id in (select id from runs where ip_hash = $1 and used_at is null order by started_at desc offset $2)`,
        [ip, OPEN_RUNS_PER_ADDRESS - 1],
      )
      const [run] = await query<{ id: string }>(`insert into runs (track_id, device_id, ip_hash) values ($1, $2::uuid, $3) returning id`, [
        body.track,
        body.device,
        ip,
      ])
      return run.id
    })
    if (id === null) return json(429, { error: 'Too many runs started. Try again in a few minutes.' })
    return json(200, { run: id })
  } catch (error) {
    console.error('[runs]', error)
    return json(503, { error: 'The leaderboard is offline' })
  }
}
