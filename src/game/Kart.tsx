import { useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { KartModel } from './KartModel'
import { kartState } from './kartState'
import { FRAME_ORDER } from './time'

/** Your car, drawn where the simulation has it (sim/kart.ts does the driving, SimLoop runs it). */
export function Kart() {
  const visual = useRef<THREE.Group>(null)

  // Every rendered frame: draw the kart between the last two simulation steps.
  useFrame(() => {
    const { sim, previous, alpha, rumble, suspension } = kartState
    kartState.position.lerpVectors(previous.position, sim.position, alpha)
    kartState.yaw = THREE.MathUtils.lerp(previous.yaw, sim.yaw, alpha)
    kartState.pitch = suspension.pitch + (Math.random() - 0.5) * 0.025 * rumble
    kartState.lift = Math.random() * 0.04 * rumble

    if (visual.current) {
      visual.current.position.copy(kartState.position)
      visual.current.position.y += suspension.rideHeight
      visual.current.rotation.y = kartState.yaw
    }
  }, FRAME_ORDER.kartPose)

  return (
    <group ref={visual}>
      <KartModel />
    </group>
  )
}
