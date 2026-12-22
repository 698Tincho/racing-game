import { QUALY_LAPS, SECTORS } from '../../../api/_rules.js'
import { selectTrack } from '../track/layout.js'
import { pitLane } from '../track/pitLane.js'
import { KartSim, type Rapier } from './kart.js'
import { endSector, startNextLap, stepLap, type LapClock } from './rules.js'

export type ReplayedLap = { timeMs: number; sectorsMs: number[] }

/**
 * Drive a qualifying run again from its recorded keys (recording.ts), out of the pit box as the
 * game does, and time its laps. `finished`: the keys drive every lap of the run.
 *
 * Selects the circuit for the whole module, so it must stay synchronous: with an `await` in here
 * two replays could mix up their circuits.
 */
export function replayRun(rapier: Rapier, circuitId: string, keys: Uint8Array): { laps: ReplayedLap[]; finished: boolean } {
  selectTrack(circuitId)
  const kart = new KartSim(rapier, pitLane.box)
  try {
    const clock: LapClock = { time: 0, nextCheckpoint: 0, sectorStart: 0, leftPits: false }
    const laps: ReplayedLap[] = []
    let sectors: number[] = []
    let phase: 'outlap' | 'racing' = 'outlap'
    const from = { x: 0, z: 0 }
    const sector = (index: number, time: number) => {
      if (sectors.length === index) sectors.push(endSector(clock, time))
    }

    for (let i = 0; i < keys.length && laps.length < QUALY_LAPS; i++) {
      from.x = kart.position.x
      from.z = kart.position.z
      kart.step(keys[i], 'drive')
      // Being put back on the track isn't driving across a line.
      if (kart.jumped) {
        from.x = kart.position.x
        from.z = kart.position.z
      }
      stepLap(phase, clock, from, kart.position, kart.inPit, {
        start: () => (phase = 'racing'),
        sector,
        lap: (time) => {
          sector(SECTORS - 1, time)
          laps.push({ timeMs: Math.round(time * 1000), sectorsMs: sectors.map((s) => Math.round(s * 1000)) })
          sectors = []
          startNextLap(clock, time)
        },
      })
    }
    return { laps, finished: laps.length === QUALY_LAPS }
  } finally {
    kart.free()
  }
}
