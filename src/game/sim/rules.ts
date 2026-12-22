import { nearestOnTrack, track } from '../track/layout.js'
import { pitLane } from '../track/pitLane.js'
import { SIM_DT } from '../time.js'
import { crossing, passCheckpoints, type Point } from '../race/lapProgress.js'

// The lap timer's rules, shared by the game and the server's replay (see kart.ts).

// The start/finish line also reaches across the pit lane, which passes it too.
const FINISH_HALF_WIDTH = 16

/** Where a lap is up to. */
export type LapClock = {
  /** Current lap time in seconds. */
  time: number
  nextCheckpoint: number
  /** Lap time when the current sector started. */
  sectorStart: number
  /** Qualy out-lap: you've left the pit lane, so the next time over the line starts the lap. */
  leftPits: boolean
}

export type LapEvents = {
  /** The out-lap is over: the first timed lap has started. */
  start: () => void
  /** The timer has moved on by a step. */
  tick?: () => void
  /** Sector `index` (all but the last, which ends with the lap) ended at lap time `time`. */
  sector: (index: number, time: number) => void
  /** The lap ended, in `time` seconds. */
  lap: (time: number) => void
}

/**
 * One step of the timer, after the car has moved from `from` to `to`: out-lap,
 * checkpoints, sectors and the finish line. Sector and lap times use the exact
 * moment within the step that the kart crossed the line. Taking the pit lane
 * skips the checkpoints it bypasses.
 */
export function stepLap(phase: 'outlap' | 'racing', clock: LapClock, from: Point, to: Point, inPit: boolean, on: LapEvents) {
  const dt = SIM_DT
  if (phase === 'outlap') {
    // Out of the pits and once round: the timed lap starts at the line.
    if (!clock.leftPits && !inPit) clock.leftPits = true
    const at = clock.leftPits ? crossing(track.finish, from, to, FINISH_HALF_WIDTH) : null
    if (at === null) return
    clock.time = dt * (1 - at)
    clock.nextCheckpoint = 0
    clock.sectorStart = 0
    on.start()
    return
  }

  clock.time += dt
  on.tick?.()
  const timeAt = (fraction: number) => clock.time - dt * (1 - fraction)
  const cps = track.checkpoints
  // The pit lane goes round these, so they count as passed.
  while (inPit && clock.nextCheckpoint < cps.length && pitLane.bypassed.has(clock.nextCheckpoint)) clock.nextCheckpoint++
  if (clock.nextCheckpoint < cps.length) {
    // By their lines, or by your place along the track (see lapProgress).
    const n = nearestOnTrack(to.x, to.z)
    for (const { index, at } of passCheckpoints(clock.nextCheckpoint, from, to, track.path[n.index].s)) {
      const sector = track.sectorEnds.indexOf(index)
      if (sector !== -1) on.sector(sector, at !== null ? timeAt(at) : clock.time)
      clock.nextCheckpoint = index + 1
    }
  } else {
    const at = crossing(track.finish, from, to, FINISH_HALF_WIDTH)
    if (at !== null) on.lap(timeAt(at))
  }
}

/** The sector that just ended at lap time `time` took this long; the next one starts here. */
export function endSector(clock: LapClock, time: number) {
  const took = time - clock.sectorStart
  clock.sectorStart = time
  return took
}

/** Straight into the next lap: it started at the line, a little before the current step ended. */
export function startNextLap(clock: LapClock, lapTime: number) {
  clock.time = Math.max(0, clock.time - lapTime)
  clock.nextCheckpoint = 0
  clock.sectorStart = 0
}
