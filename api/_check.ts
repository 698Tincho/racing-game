// Drives a run again from its recorded keys, with the game's own driving code, and notes whether
// it gives the lap the browser sent (lap_checks in db/schema.sql). A made-up time, or one from a
// car changed in the browser, won't come out the same.
//
// It only takes notes for now: nothing here changes the board or what the player sees.

import { query } from './_db.js'
import type { LapSubmission } from './_rules.js'
import { readRecording } from '../src/game/sim/recording.js'
import { SIM_DT } from '../src/game/time.js'

export type LapCheck = {
  status: 'match' | 'different' | 'unfinished' | 'no recording' | 'bad recording'
  replayMs: number | null
  runMs: number | null
}

/** Whether driving `recording` again gives this lap as the run's best. */
export async function driveAgain(lap: Pick<LapSubmission, 'track' | 'timeMs' | 'sectorsMs'>, recording: unknown): Promise<LapCheck> {
  if (recording === undefined || recording === null) return { status: 'no recording', replayMs: null, runMs: null }
  const keys = readRecording(recording)
  if (!keys) return { status: 'bad recording', replayMs: null, runMs: null }
  // Loaded only here, so if the driving code can't load, laps are still taken.
  const [{ default: RAPIER }, { replayRun }] = await Promise.all([import('@dimforge/rapier3d-compat'), import('../src/game/sim/replay.js')])
  await RAPIER.init()
  const { laps, finished } = replayRun(RAPIER, lap.track, keys)
  const best = laps.length ? laps.reduce((a, b) => (b.timeMs < a.timeMs ? b : a)) : null
  const same = best !== null && best.timeMs === lap.timeMs && best.sectorsMs.every((s, i) => s === lap.sectorsMs[i])
  return {
    status: !finished ? 'unfinished' : same ? 'match' : 'different',
    replayMs: best?.timeMs ?? null,
    runMs: Math.round(keys.length * SIM_DT * 1000),
  }
}

const browserOf = (userAgent: string) =>
  /Firefox\//.test(userAgent) ? 'firefox' : /Chrom(e|ium)\//.test(userAgent) ? 'chrome' : /Safari\//.test(userAgent) ? 'safari' : 'other'

/** Checks a lap that's been taken and notes the result. Never throws: the lap is already in. */
export async function checkLap(lap: LapSubmission, recording: unknown, elapsedMs: number, userAgent: string) {
  try {
    // Noted before driving, so a check that dies halfway still shows up, as 'checking'.
    const [{ id }] = await query<{ id: string }>(
      `insert into lap_checks (run_id, track_id, device_id, nickname, claimed_ms, status, elapsed_ms, browser, recording)
       values ($1::uuid, $2, $3::uuid, $4, $5, 'checking', $6, $7, $8) returning id`,
      [lap.run, lap.track, lap.device, lap.nickname, lap.timeMs, elapsedMs, browserOf(userAgent), readRecording(recording) ? recording : null],
    )
    // Driving takes the processor for a moment: let the answer to the player go out first.
    await new Promise((resolve) => setTimeout(resolve, 50))
    try {
      const check = await driveAgain(lap, recording)
      await query(`update lap_checks set status = $2, replay_ms = $3, run_ms = $4 where id = $1`, [id, check.status, check.replayMs, check.runMs])
      if (check.status !== 'match') console.warn('[check]', lap.track, 'sent', lap.timeMs, 'driven again', check.replayMs, check.status)
    } catch (error) {
      await query(`update lap_checks set status = 'error' where id = $1`, [id])
      throw error
    }
    await query(
      `delete from lap_checks c where created_at < now() - interval '90 days'
        and not exists (select 1 from laps l where l.track_id = c.track_id and l.device_id = c.device_id and l.time_ms = c.claimed_ms)`,
    )
  } catch (error) {
    console.error('[check]', error)
  }
}
