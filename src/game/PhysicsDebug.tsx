import { useMemo } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { simulation } from './SimLoop'

/** The physics engine's own drawing of the walls, the ground and the ball (open the game with ?debug). */
export function PhysicsDebug() {
  const geometry = useMemo(() => new THREE.BufferGeometry(), [])
  useFrame(() => {
    if (!simulation.kart) return
    const { vertices, colors } = simulation.kart.world.debugRender()
    geometry.setAttribute('position', new THREE.BufferAttribute(vertices, 3))
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 4))
  })
  return (
    <lineSegments geometry={geometry} frustumCulled={false}>
      <lineBasicMaterial vertexColors toneMapped={false} />
    </lineSegments>
  )
}
