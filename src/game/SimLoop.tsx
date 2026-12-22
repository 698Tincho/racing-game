import { use, useLayoutEffect, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import { useKeyboardControls } from '@react-three/drei'
import RAPIER from '@dimforge/rapier3d-compat'
import { kartState } from './kartState'
import { updateTelemetry } from './telemetry'
import { nearestOnTrack, track } from './track/layout'
import { pitLane } from './track/pitLane'
import { recordFrame, resetRecorder } from './race/ghostLap'
import { runRecording } from './race/runRecording'
import { race, useGame } from './race/store'
import { KartSim } from './sim/kart'
import { BACK, FORWARD, LEFT, RESET, RIGHT } from './sim/recording'
import { stepLap } from './sim/rules'
import type { Controls } from './controls'
import { FRAME_ORDER, SIM_DT, frameStep } from './time'

// Keeps rounding errors in the frame time from delaying a step by a whole frame.
const EPSILON = 1e-9

/** The physics engine is WebAssembly: it has to load before the first step. */
const rapierReady = RAPIER.init()

/** The simulation that's running now. */
export const simulation = { kart: null as KartSim | null }

const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))

type Keys = Record<Controls, boolean>
const heldKeys = (k: Keys) => (k.forward ? FORWARD : 0) | (k.back ? BACK : 0) | (k.left ? LEFT : 0) | (k.right ? RIGHT : 0) | (k.reset ? RESET : 0)

/** Put the car at the start: your pit box for a qualifying out-lap, else pole position. */
function toTheStart() {
  simulation.kart?.free()
  // A new simulation each time, so a run can be driven again from its keys alone (sim/kart.ts).
  const outlap = useGame.getState().phase === 'outlap'
  simulation.kart = new KartSim(RAPIER, outlap ? pitLane.box : track.start)
  if (outlap) runRecording.start()
}

/** One simulation step: the car, then the race rules (countdown, timer, "wrong way"). */
function step(kart: KartSim, keys: number) {
  const { phase } = useGame.getState()
  const driving = phase === 'racing' || phase === 'outlap'
  if (driving) runRecording.add(keys)

  const from = { x: kart.position.x, z: kart.position.z }
  kart.step(keys, driving ? 'drive' : phase === 'results' ? 'stop' : 'hold')
  updateTelemetry(kart)
  // Being put back on the track isn't driving across a line.
  if (kart.jumped) {
    from.x = kart.position.x
    from.z = kart.position.z
  }

  if (phase === 'countdown') {
    race.countdown -= SIM_DT
    if (race.countdown <= 0) {
      race.countdown = 0
      race.time = 0
      resetRecorder()
      useGame.setState({ phase: 'racing' })
    }
  } else if (driving) {
    const pos = kart.position
    stepLap(phase, race, from, pos, kart.inPit, {
      start: () => {
        resetRecorder()
        useGame.setState({ phase: 'racing' })
      },
      tick: () => {
        race.sinceLap += SIM_DT
        recordFrame(race.time, { x: pos.x, z: pos.z, yaw: kart.yaw, speed: kart.speed, steer: kart.steer })
      },
      sector: (index, time) => useGame.getState().completeSector(index, time),
      lap: (time) => useGame.getState().finishLap(time),
    })
    if (phase === 'racing') race.wrongWay = !kart.inPit && kart.speed > 2 && Math.abs(wrapAngle(kart.yaw - nearestOnTrack(pos.x, pos.z).yaw)) > 1.9
  }
}

/**
 * Runs the simulation in fixed steps, as many as the time since the last frame
 * calls for. Mounted again for each circuit. Renders nothing.
 */
export function SimLoop() {
  use(rapierReady)
  const [, getKeys] = useKeyboardControls<Controls>()
  const accumulator = useRef(0)
  const gridId = useRef(useGame.getState().gridId)

  useLayoutEffect(() => {
    gridId.current = useGame.getState().gridId
    toTheStart()
    const { position, yaw } = simulation.kart!
    for (const pose of [kartState.sim, kartState.previous]) {
      pose.position.copy(position)
      pose.yaw = yaw
    }
    // Handy while developing: inspect `track` from the browser console.
    if (import.meta.env.DEV) Object.assign(window, { track })
    return () => {
      simulation.kart?.free()
      simulation.kart = null
    }
  }, [])

  useFrame((_, delta) => {
    accumulator.current += frameStep(delta)
    while (accumulator.current >= SIM_DT - EPSILON) {
      // New lap (or back to menu).
      const game = useGame.getState()
      if (game.gridId !== gridId.current) {
        gridId.current = game.gridId
        toTheStart()
      }
      step(simulation.kart!, heldKeys(getKeys()))
      accumulator.current -= SIM_DT
    }
    kartState.alpha = Math.min(Math.max(accumulator.current / SIM_DT, 0), 1)
  }, FRAME_ORDER.simulation)

  return null
}
