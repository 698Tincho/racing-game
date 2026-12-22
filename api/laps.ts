// POST /api/laps: a qualifying lap from the game, for the board.
//
//   {"track":"lider-7","device":"<uuid>","run":"<uuid>","nickname":"TINCHO","carId":"race",
//    "timeMs":36811,"sectorsMs":[12001,12500,12310],"keys":"B120F30A..."}
//
// No accounts, so the checks are about believability (_rules.ts), the run's ticket (runs.ts: the
// lap must come from a run that took at least as long as driving it would) and pace: a few
// submissions a minute per address. Each browser keeps only its best per track; a slower lap
// changes nothing.
//
// `keys` is the run's recording (src/game/sim/recording.ts). After answering, the server drives
// the run again from it and notes whether it gets the same lap (_check.ts). That's only noted for
// now: a lap is never turned away for it.

import { waitUntil } from '@vercel/functions'
import { hasDatabase, oneAtATime, query } from './_db.js'
import { addressHash, json, readBoard } from './_board.js'
import { minRunMs, readSubmission } from './_rules.js'
import { checkLap } from './_check.js'

/** The lap, and up to MAX_RECORDING_CHARS of recording. */
const MAX_BYTES = 45_000
const ATTEMPTS_PER_WINDOW = 20
const WINDOW = '10 minutes'

export async function POST(request: Request) {
  if (!hasDatabase()) return json(503, { error: 'The leaderboard is offline' })
  if (Number(request.headers.get('content-length')) > MAX_BYTES) return json(413, { error: 'Too large' })
  const text = await request.text()
  if (text.length > MAX_BYTES) return json(413, { error: 'Too large' })
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    return json(400, { error: 'Not JSON' })
  }
  const read = readSubmission(body)
  if ('error' in read) return json(400, { error: read.error })
  const { lap } = read

  try {
    // Pace: count this address's recent submissions first, then note this one.
    const ip = addressHash(request)
    const allowed = await oneAtATime(ip, async (query) => {
      const [{ count }] = await query<{ count: number }>(
        `select count(*)::int as count from lap_attempts where ip_hash = $1 and at > now() - $2::interval`,
        [ip, WINDOW],
      )
      if (count >= ATTEMPTS_PER_WINDOW) return false
      await query(`insert into lap_attempts (ip_hash) values ($1)`, [ip])
      return true
    })
    if (!allowed) return json(429, { error: 'Too many laps sent. Try again in a few minutes.' })
    await query(`delete from lap_attempts where at < now() - interval '1 day'`)

    // The run's ticket: this browser's, for this track, unused, and old enough for the whole run.
    // Taken in the same statement that checks it, so it can only ever be used once.
    const taken = await query<{ elapsed_ms: number }>(
      `update runs set used_at = now()
        where id = $1::uuid and device_id = $2::uuid and track_id = $3 and used_at is null
          and started_at > now() - interval '2 hours'
          and now() - started_at >= make_interval(secs => $4::double precision / 1000)
        returning round(extract(epoch from now() - started_at) * 1000)::int as elapsed_ms`,
      [lap.run, lap.device, lap.track, minRunMs(lap.timeMs)],
    )
    if (taken.length === 0) {
      const [run] = await query<{ waiting: boolean }>(
        `select (used_at is null and started_at > now() - interval '2 hours') as waiting
           from runs where id = $1::uuid and device_id = $2::uuid and track_id = $3`,
        [lap.run, lap.device, lap.track],
      )
      return json(403, { error: run?.waiting ? 'Too soon: that run is shorter than its laps' : 'This lap is not from a qualifying run' })
    }

    // Keep the browser's best: a new row, or an update only when this lap is faster.
    const saved = await query(
      `insert into laps (track_id, device_id, nickname, time_ms, sectors_ms, car_id)
       values ($1, $2::uuid, $3, $4, $5::int[], $6)
       on conflict (track_id, device_id) do update
         set nickname = excluded.nickname, time_ms = excluded.time_ms, sectors_ms = excluded.sectors_ms,
             car_id = excluded.car_id, updated_at = now()
         where excluded.time_ms < laps.time_ms
       returning id`,
      [lap.track, lap.device, lap.nickname, lap.timeMs, lap.sectorsMs, lap.carId],
    )
    const board = await readBoard(lap.track, lap.device)
    // Carries on after the answer has gone out, so the player doesn't wait for it.
    waitUntil(checkLap(lap, (body as { keys?: unknown }).keys, taken[0].elapsed_ms, request.headers.get('user-agent') ?? ''))
    return json(200, { ...board, improved: saved.length > 0 })
  } catch (error) {
    console.error('[laps]', error)
    return json(503, { error: 'The leaderboard is offline' })
  }
}
