import * as THREE from 'three'
import { kartState } from './kartState'
import { useGame } from './race/store'
import type { KartSim } from './sim/kart'
import { RUNOFF_Y } from './track/layout'
import { PIT_LANE_Y } from './track/pitLane'
import { SIM_DT } from './time'
import { TUNING as T } from './tuning'

// How high each surface is drawn relative to the road, in metres.
const SURFACE_HEIGHT = { road: 0, runoff: RUNOFF_Y, kerb: 0.08, grass: -0.08, gravel: -0.08, pit: PIT_LANE_Y } as const

const { clamp, damp } = THREE.MathUtils

/** Kept from step to step, for the body's movement. */
const body = { speed: 0, kart: null as KartSim | null }

/** After each simulation step: what the visuals, the sound and the race display read (see kartState). */
export function updateTelemetry(kart: KartSim) {
  const dt = SIM_DT
  const s = kartState
  const { speed, steer, throttle, grounded, surface } = kart

  // The kart jumped (put on the grid or back on the track): don't draw it travelling there.
  const jumped = kart.jumped || body.kart !== kart
  body.kart = kart
  if (jumped) s.teleports++
  else {
    s.previous.position.copy(s.sim.position)
    s.previous.yaw = s.sim.yaw
  }
  s.sim.position.copy(kart.position)
  s.sim.yaw = kart.yaw
  if (jumped) {
    s.previous.position.copy(s.sim.position)
    s.previous.yaw = s.sim.yaw
  }

  if (useGame.getState().phase === 'racing' && kart.lost > 3) s.impact = Math.min(1, Math.max(s.impact, kart.lost / 12))
  s.impact = Math.max(0, s.impact - dt * 2.5)

  const accel = (speed - body.speed) / dt
  body.speed = speed

  // Tyre scrub for the smoke: sliding sideways, or turning hard at speed.
  s.slip = grounded ? Math.abs(kart.slide) + Math.abs(steer) * Math.abs(speed) * 0.2 : 0
  s.launch = grounded && throttle > 0 && speed < 10 && speed > 0.5 ? 1 - speed / 10 : 0
  const speedNorm = clamp(Math.abs(speed) / T.maxSpeed, 0, 1)
  // Nose lifts when you accelerate, dips when you brake.
  s.suspension.pitch = damp(s.suspension.pitch, grounded ? clamp(-accel / 250, -0.07, 0.07) : 0, 8, dt)
  // Body rolls to the outside of the turn.
  s.roll = damp(s.roll, grounded ? steer * speedNorm * 0.15 : 0, 8, dt)

  // Kerbs and rough ground make the kart buzz.
  const roughness = surface === 'kerb' ? 1 : surface === 'grass' || surface === 'gravel' ? 0.45 : 0
  s.rumble = grounded ? roughness * clamp(Math.abs(speed) / 12, 0, 1) : 0
  s.surface = surface
  s.inPit = kart.inPit
  s.limiter = kart.limiter
  // Physics is one flat plane; the wheels follow the real surface height.
  s.suspension.rideHeight = damp(s.suspension.rideHeight, SURFACE_HEIGHT[surface], 18, dt)

  s.speed = speed
  s.throttle = throttle
  s.steer = steer
  s.drift = kart.drift
  s.grounded = grounded
}
