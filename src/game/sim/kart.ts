import type RAPIER from '@dimforge/rapier3d-compat'
import { BARRIER_HEIGHT, BARRIER_THICKNESS, ROAD_HALF_WIDTH, WALL_OUTER, nearestOnTrack, surfaceFromNearest, track, type Pose, type Surface } from '../track/layout.js'
import { PIECES } from '../track/pieces.js'
import { PIT_LANE_HALF_WIDTH, PIT_SPEED, nearPitLane, pitLane, pitNearest } from '../track/pitLane.js'
import { TUNING as T } from '../tuning.js'
import { SIM_DT } from '../time.js'
import { clamp, cos as cosOf, damp, decay, hypot, lerp, moveToward, sin as sinOf, smoothstep } from './exact.js'
import { BACK, FORWARD, LEFT, RESET, RIGHT } from './recording.js'

// ---------------------------------------------------------------------------
// The car's driving, with nothing about drawing it. The game runs this, and so
// does the server when it re-drives a run from its recorded keys (replay.ts),
// so the same keys must always give exactly the same lap:
//   - no Math.sin, Math.exp, Math.hypot...: they differ between browsers. Use exact.ts.
//   - nothing from outside but the keys and the phase: no clock, no random.
//   - a fresh KartSim for every run: the physics engine remembers earlier contacts.
// ---------------------------------------------------------------------------

/** The physics engine's module, once it's loaded (RAPIER.init()). */
export type Rapier = typeof RAPIER

/** How high above the road the car is dropped in. */
const SPAWN_Y = 1.2
// The walls stop you well before this, so being further out means something went wrong.
const OFF_TRACK_DISTANCE = WALL_OUTER + 3
// How hard the pit limiter slows you to the limit, m/s².
const LIMITER_BRAKE = 30

/**
 * What the car may do this step. `drive`: a lap is running. `hold`: kept still on the grid (menu
 * and countdown). `stop`: the run is over, it pulls up gently.
 */
export type KartMode = 'drive' | 'hold' | 'stop'

// (The pit lane runs through where the track's barrier would be.)
const collisionWalls = () => [...track.barriers.flatMap((b) => b.segments.filter((w) => !nearPitLane(w.x, w.z))), ...pitLane.walls.segments]

/**
 * Arcade kart controller, on the selected circuit.
 *
 * Physics only sees a frictionless ball with locked rotation, a flat ground and
 * the walls. Every step we read the ball's velocity, split it into "forward" and
 * "sideways" relative to the kart's heading, apply engine/brake/grip to each
 * part, and write it back.
 */
export class KartSim {
  readonly world: RAPIER.World
  private readonly body: RAPIER.RigidBody

  /** Where the last step ended, at road height. */
  readonly position = { x: 0, y: 0, z: 0 }
  yaw: number
  speed = 0 // forward, m/s
  slide = 0 // sideways, m/s
  steer = 0 // smoothed, -1 (right) .. 1 (left)
  drift = 0 // 0..1
  throttle = 0
  grounded = true
  surface: Surface = 'road'
  inPit = false
  limiter = false
  /** Speed the last step's physics took away: a wall hit. */
  lost = 0
  /** Whether the last step put the car back on the track, so it isn't taken for driving. */
  jumped = true

  private lastSetSpeed = 0

  constructor(
    private readonly rapier: Rapier,
    spawn: Pose,
  ) {
    const world = new rapier.World({ x: 0, y: -20, z: 0 })
    world.timestep = SIM_DT
    this.world = world

    const fixed = world.createRigidBody(rapier.RigidBodyDesc.fixed())
    world.createCollider(rapier.ColliderDesc.cuboid(400, 0.5, 400).setTranslation(0, -0.5, 0), fixed)
    for (const w of collisionWalls()) {
      world.createCollider(
        rapier.ColliderDesc.cuboid(BARRIER_THICKNESS / 2, BARRIER_HEIGHT / 2, w.length / 2)
          .setTranslation(w.x, BARRIER_HEIGHT / 2 - 0.2, w.z)
          .setRotation({ x: 0, y: sinOf(w.yaw / 2), z: 0, w: cosOf(w.yaw / 2) }),
        fixed,
      )
    }

    this.body = world.createRigidBody(
      rapier.RigidBodyDesc.dynamic().setTranslation(spawn.x, SPAWN_Y, spawn.z).lockRotations().setCcdEnabled(true).setCanSleep(false),
    )
    world.createCollider(
      rapier.ColliderDesc.ball(T.radius).setFriction(0).setFrictionCombineRule(rapier.CoefficientCombineRule.Min).setRestitution(0.1),
      this.body,
    )
    this.yaw = spawn.yaw
    this.readPosition()
  }

  free() {
    this.world.free()
  }

  private readPosition() {
    const p = this.body.translation()
    this.position.x = p.x
    this.position.y = p.y - T.radius
    this.position.z = p.z
  }

  private teleport(at: Pose) {
    this.body.setTranslation({ x: at.x, y: SPAWN_Y, z: at.z }, true)
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true)
    this.lastSetSpeed = 0
    this.yaw = at.yaw
    this.steer = 0
    this.drift = 0
    this.jumped = true
  }

  /** One step of SIM_DT with these keys held (see recording.ts). */
  step(keys: number, mode: KartMode) {
    const rb = this.body
    const dt = SIM_DT
    const canDrive = mode === 'drive'
    const held = mode === 'hold'
    this.jumped = false

    // R, falling off the world, or somehow ending up behind the tyre walls:
    // back on the road at the closest point, facing the way the track goes.
    const here = rb.translation()
    const nearest = nearestOnTrack(here.x, here.z)
    const pit = pitNearest(here.x, here.z)
    const inPit = pit.dist < PIT_LANE_HALF_WIDTH + 2
    const pressedReset = canDrive && (keys & RESET) !== 0
    if (pressedReset || here.y < -10 || (!inPit && nearest.dist > OFF_TRACK_DISTANCE)) this.teleport(nearest)

    // You can only drive while a lap is running. During the countdown the
    // kart is held on the grid; after a qualy lap it brakes to a stop.
    const pressed = (key: number) => (keys & key ? 1 : 0)
    const throttle = canDrive ? pressed(FORWARD) - pressed(BACK) : 0
    let surface = surfaceFromNearest(nearest)
    // The outside kerb where the pit lane crosses it isn't there: it's run-off.
    if (surface === 'kerb' && nearest.side !== PIECES[track.pieces[track.path[nearest.index].piece].id].corner?.inside) {
      if (pitLane.kerbless.has(track.path[nearest.index].piece)) surface = 'runoff'
    }
    // Off the track's own asphalt and on the lane: the pit lane (and its limiter).
    if (surface !== 'kerb' && nearest.dist > ROAD_HALF_WIDTH + 0.15 && pit.dist <= PIT_LANE_HALF_WIDTH + 0.3) surface = 'pit'
    const limiter = surface === 'pit' && pitLane.path[pit.index].limiter
    const steerInput = canDrive ? pressed(LEFT) - pressed(RIGHT) : 0
    this.steer = damp(this.steer, steerInput, T.steerResponse, dt)

    const p = rb.translation()
    const v = rb.linvel()

    // Are we touching the ground? Cast a short ray straight down from the ball.
    const ray = new this.rapier.Ray({ x: p.x, y: p.y, z: p.z }, { x: 0, y: -1, z: 0 })
    const grounded = this.world.castRay(ray, T.radius + 0.25, true, undefined, undefined, undefined, rb) !== null

    // Wall hit? Physics just took away a chunk of the speed we asked for last step.
    this.lost = this.lastSetSpeed - hypot(v.x, v.z)

    // Split velocity into forward / sideways relative to the heading.
    let sin = sinOf(this.yaw)
    let cos = cosOf(this.yaw)
    let fwdSpeed = v.x * sin + v.z * cos
    let latSpeed = v.x * -cos + v.z * sin

    // Full steering and throttle at speed on tarmac: the back steps out.
    const onTarmac = surface !== 'grass' && surface !== 'gravel'
    const wantsDrift =
      grounded && !held && onTarmac && throttle > 0
        ? smoothstep(Math.abs(this.steer), 0.6, 0.92) * smoothstep(fwdSpeed / T.maxSpeed, T.driftFromSpeed, T.driftFromSpeed + 0.25)
        : 0
    const driftRate = wantsDrift > this.drift ? T.driftBuild : T.driftRelease
    this.drift = moveToward(this.drift, wantsDrift, driftRate * dt)

    if (held) {
      fwdSpeed = 0
      latSpeed = 0
      rb.setLinvel({ x: 0, y: v.y, z: 0 }, true)
    } else if (grounded) {
      // Grass and gravel lower your top speed and grip, and bleed off any
      // extra speed you carried in: running wide costs time.
      const ground = T.surfaces[surface]
      const maxSpeed = limiter ? Math.min(PIT_SPEED, T.maxSpeed * ground.maxSpeed) : T.maxSpeed * ground.maxSpeed
      if (throttle > 0) {
        if (fwdSpeed < 0) fwdSpeed = Math.min(0, fwdSpeed + T.brake * dt)
        else if (fwdSpeed < maxSpeed) {
          // Strong pull at low speed, tapering off near top speed.
          const share = fwdSpeed / maxSpeed
          const curve = Math.max(0.1, 1 - share * share)
          fwdSpeed = Math.min(maxSpeed, fwdSpeed + T.accel * ground.accel * curve * dt)
        }
      } else if (throttle < 0) {
        if (fwdSpeed > 0.5) fwdSpeed = Math.max(0, fwdSpeed - T.brake * dt)
        else fwdSpeed = Math.max(-T.maxReverse * ground.maxSpeed, fwdSpeed - T.reverseAccel * ground.accel * dt)
      } else if (mode === 'stop') {
        // Qualy run done: pull up gently while the results come up.
        fwdSpeed = moveToward(fwdSpeed, 0, T.brake * 0.35 * dt)
      } else {
        fwdSpeed = moveToward(fwdSpeed, 0, T.coast * dt)
      }
      if (fwdSpeed > maxSpeed) fwdSpeed = moveToward(fwdSpeed, maxSpeed, (limiter ? LIMITER_BRAKE : ground.drag) * dt)

      // Drifting: less sideways grip, a bit more rotation, and sliding scrubs off speed.
      const driftGrip = 1 - this.drift * (1 - T.driftGrip)
      latSpeed *= decay(-T.grip * ground.grip * driftGrip * dt)
      fwdSpeed -= Math.abs(latSpeed) * this.drift * T.driftScrub * dt

      // You can only turn while moving; reversing flips the steering, like a car.
      const speedFactor = clamp(fwdSpeed / T.turnFullSpeedAt, -1, 1)
      const highSpeedLoss = 1 - T.highSpeedTurnLoss * clamp(Math.abs(fwdSpeed) / T.maxSpeed, 0, 1)
      const driftTurn = 1 + T.driftTurn * this.drift
      this.yaw += this.steer * T.turnRate * speedFactor * highSpeedLoss * driftTurn * dt

      const oldSin = sin
      const oldCos = cos
      sin = sinOf(this.yaw)
      cos = cosOf(this.yaw)

      // With grip, the kart goes where its nose points. Drifting, it keeps
      // travelling the way it was going while the nose turns: that's the slide.
      if (this.drift > 0) {
        const worldX = oldSin * fwdSpeed - oldCos * latSpeed
        const worldZ = oldCos * fwdSpeed + oldSin * latSpeed
        fwdSpeed = lerp(fwdSpeed, worldX * sin + worldZ * cos, this.drift)
        latSpeed = lerp(latSpeed, worldX * -cos + worldZ * sin, this.drift)
      }

      rb.setLinvel({ x: sin * fwdSpeed + -cos * latSpeed, y: v.y, z: cos * fwdSpeed + sin * latSpeed }, true)
    }

    this.lastSetSpeed = hypot(fwdSpeed, latSpeed)
    this.speed = fwdSpeed
    this.slide = latSpeed
    this.throttle = throttle
    this.grounded = grounded
    this.surface = surface
    this.inPit = inPit
    this.limiter = limiter

    this.world.step()
    this.readPosition()
  }
}
