import { useEffect, useMemo, useRef, type PointerEvent as ReactPointerEvent } from 'react'
import { Canvas, useFrame } from '@react-three/fiber'
import {
  animate,
  motion,
  useMotionValue,
  useReducedMotion,
  useSpring,
  type MotionValue,
  type PanInfo,
  type Transition,
} from 'motion/react'
import { EdgesGeometry, Group } from 'three'
import { landingEuler, numberTexture, type DieSpec, type SpinRequest } from '../dice'

interface DieProps {
  spec: DieSpec
  spin: SpinRequest | null
  settled: boolean
  onRoll: (power?: number, dir?: number) => void
  onLand: (value: number) => void
  onInterrupt: () => void
}

const TAU = Math.PI * 2

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))

const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms))

/** Diferença angular pelo caminho mais curto (radianos). */
function shortestDelta(from: number, to: number): number {
  let delta = (to - from) % TAU
  if (delta > Math.PI) delta -= TAU
  if (delta < -Math.PI) delta += TAU
  return delta
}

export function Die({ spec, spin, settled, onRoll, onLand, onInterrupt }: DieProps) {
  const reduce = useReducedMotion() ?? false

  // O dado nasce já assentado: face de frente, numeral em pé.
  const initial = useMemo(() => landingEuler(spec, 1), [spec])

  // Rotação 3D do sólido — lida pelo useFrame dentro do canvas.
  const rotX = useMotionValue(initial[0])
  const rotY = useMotionValue(initial[1])
  const rotZ = useMotionValue(initial[2])

  // Paralaxe do ponteiro, aplicada a um grupo externo.
  const hoverXRaw = useMotionValue(0)
  const hoverYRaw = useMotionValue(0)
  const hoverX = useSpring(hoverXRaw, { stiffness: 110, damping: 17, mass: 0.4 })
  const hoverY = useSpring(hoverYRaw, { stiffness: 110, damping: 17, mass: 0.4 })

  // Posição do arrasto e "respiro" da escala.
  const x = useMotionValue(0)
  const y = useMotionValue(0)
  const squash = useMotionValue(1)

  const active = useRef<{ stop: () => void }[]>([])
  const lastDragEnd = useRef(0)

  // `spin` é um pedido de uso único: o App o limpa quando a rolagem termina.
  useEffect(() => {
    if (!spin) return

    let alive = true
    let releaseSquash: number | undefined

    const stopAnimations = () => {
      active.current.forEach((controls) => controls.stop())
      active.current = []
    }

    const run = (value: MotionValue<number>, target: number, options: Transition) =>
      new Promise<void>((resolve) => {
        const controls = animate(value, target, { ...options, onComplete: () => resolve() })
        active.current.push(controls)
      })

    stopAnimations()

    const [endX, endY, endZ] = landingEuler(spec, spin.value)
    // Voltas INTEIRAS: somar fração de volta mudaria a face final.
    const turns = reduce ? 0 : Math.max(1, Math.round(1.4 + spin.power * 1.8))
    const dir = spin.dir >= 0 ? 1 : -1

    const targetX = rotX.get() + shortestDelta(rotX.get(), endX) + TAU * turns * dir
    const targetY = rotY.get() + shortestDelta(rotY.get(), endY) - TAU * turns
    const targetZ = rotZ.get() + shortestDelta(rotZ.get(), endZ) + TAU * Math.round(turns / 2)

    if (reduce) {
      animate(rotX, targetX, { duration: 0.4, ease: 'easeOut' })
      animate(rotY, targetY, { duration: 0.4, ease: 'easeOut' })
      animate(rotZ, targetZ, { duration: 0.4, ease: 'easeOut' })
      animate(squash, 1.05, { duration: 0.2, ease: 'easeOut' })
      void (async () => {
        await wait(440)
        if (alive) onLand(spin.value)
      })()
      return
    }

    const spring: Transition = {
      type: 'spring',
      stiffness: 38,
      damping: 11.5,
      mass: 1.05,
      restDelta: 0.02,
    }
    const velocity = dir * (3 + spin.power * 6)

    const rotation = Promise.all([
      run(rotX, targetX, { ...spring, velocity: velocity * 0.35 }),
      run(rotY, targetY, { ...spring, velocity }),
      run(rotZ, targetZ, { ...spring, velocity: velocity * 0.18 }),
    ])

    animate(squash, 1.055, { duration: 0.16, ease: 'easeOut' })
    releaseSquash = window.setTimeout(
      () => animate(squash, 1, { type: 'spring', stiffness: 210, damping: 15 }),
      170,
    )

    void (async () => {
      await rotation
      if (!alive) return
      onLand(spin.value)
    })()

    return () => {
      alive = false
      if (releaseSquash) window.clearTimeout(releaseSquash)
      stopAnimations()
    }
  }, [spin, spec, reduce, onLand, rotX, rotY, rotZ, squash])

  // Um arrasto novo interrompe o giro em andamento de forma limpa.
  const handleDragStart = () => {
    active.current.forEach((controls) => controls.stop())
    active.current = []
    onInterrupt()
  }

  // O deslocamento do ponteiro gira o sólido em torno dos eixos da tela.
  const handleDrag = (_event: unknown, info: PanInfo) => {
    rotY.set(rotY.get() + info.delta.x * 0.014)
    rotX.set(rotX.get() + info.delta.y * 0.014)
  }

  // Ao soltar, a velocidade do gesto define potência e direção do sorteio.
  const handleDragEnd = (_event: unknown, info: PanInfo) => {
    lastDragEnd.current = performance.now()

    const home: Transition = { type: 'spring', stiffness: 240, damping: 26 }
    const fling = (value: number) => clamp(value, -1400, 1400)
    animate(x, 0, { ...home, velocity: fling(info.velocity.x) })
    animate(y, 0, { ...home, velocity: fling(info.velocity.y) })

    const speed = Math.hypot(info.velocity.x, info.velocity.y)
    const power = clamp(speed / 1100, 0.12, 2.6)
    const dir = info.velocity.x !== 0 ? Math.sign(info.velocity.x) : rotY.get() >= 0 ? 1 : -1
    onRoll(power, dir)
  }

  const handleClick = () => {
    // Ignora o clique fantasma que o navegador emite ao final de um arrasto.
    if (performance.now() - lastDragEnd.current < 320) return
    onRoll(1.15 + Math.random() * 0.4, Math.random() < 0.5 ? -1 : 1)
  }

  const handlePointerMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (reduce) return
    const rect = event.currentTarget.getBoundingClientRect()
    const nx = ((event.clientX - rect.left) / rect.width) * 2 - 1
    const ny = ((event.clientY - rect.top) / rect.height) * 2 - 1
    hoverYRaw.set(clamp(nx, -1, 1) * 0.16)
    hoverXRaw.set(clamp(-ny, -1, 1) * 0.12)
  }

  const resetParallax = () => {
    hoverXRaw.set(0)
    hoverYRaw.set(0)
  }

  return (
    <motion.button
      type="button"
      className={settled ? 'die is-settled' : 'die'}
      aria-label={`Rolar ${spec.id}`}
      onClick={handleClick}
      drag
      dragElastic={0.14}
      dragMomentum={false}
      dragConstraints={{ left: -150, right: 150, top: -130, bottom: 130 }}
      whileHover={reduce ? undefined : { scale: 1.03 }}
      whileTap={{ scale: 0.98 }}
      style={{ x, y, touchAction: 'none' }}
      onDragStart={handleDragStart}
      onDrag={handleDrag}
      onDragEnd={handleDragEnd}
      onPointerMove={handlePointerMove}
      onPointerLeave={resetParallax}
    >
      <motion.span
        className="die-glow"
        aria-hidden="true"
        initial={false}
        animate={{ opacity: settled ? 0.9 : 0, scale: settled ? 1 : 0.86 }}
        transition={{ type: 'spring', stiffness: 140, damping: 22 }}
      />

      <Canvas
        className="die-canvas"
        camera={{ position: [0, 0, 4.5], fov: 34 }}
        dpr={[1, 2]}
        gl={{ antialias: true, alpha: true, powerPreference: 'high-performance' }}
        style={{ pointerEvents: 'none' }}
      >
        <DieScene
          spec={spec}
          rotX={rotX}
          rotY={rotY}
          rotZ={rotZ}
          hoverX={hoverX}
          hoverY={hoverY}
          squash={squash}
          settled={settled}
        />
      </Canvas>
    </motion.button>
  )
}

interface DieSceneProps {
  spec: DieSpec
  rotX: MotionValue<number>
  rotY: MotionValue<number>
  rotZ: MotionValue<number>
  hoverX: MotionValue<number>
  hoverY: MotionValue<number>
  squash: MotionValue<number>
  settled: boolean
}

function DieScene({ spec, rotX, rotY, rotZ, hoverX, hoverY, squash, settled }: DieSceneProps) {
  const tilt = useRef<Group>(null)
  const solid = useRef<Group>(null)

  const edges = useMemo(() => new EdgesGeometry(spec.geometry, 18), [spec.geometry])

  // As motion values são a fonte da verdade: o Motion anima, o useFrame aplica.
  // A inclinação fixa (pitch + yaw) revela as faces vizinhas e dá volume ao
  // sólido, sem tirar o numeral da face da frente de pé.
  useFrame(() => {
    if (tilt.current) {
      tilt.current.rotation.set(
        spec.tilt[0] + (settled ? 0 : hoverX.get()),
        spec.tilt[1] + (settled ? 0 : hoverY.get()),
        0,
      )
    }
    if (solid.current) {
      solid.current.rotation.set(rotX.get(), rotY.get(), rotZ.get())
      solid.current.scale.setScalar(squash.get())
    }
  })


  return (
    <>
      <ambientLight intensity={0.9} />
      <hemisphereLight args={['#dbe4f2', '#0b0f15', 1.6]} />
      <directionalLight position={[4, 6, 8]} intensity={3.1} />
      <directionalLight position={[-6, 1, 6]} intensity={1.1} />
      <directionalLight position={[-3, -2, 2]} intensity={0.6} color={spec.accent} />
      <pointLight position={[0, -3.4, -4]} intensity={18} distance={16} color={spec.accent} />

      <group ref={tilt}>
        <group ref={solid}>
          <mesh geometry={spec.geometry}>
            <meshPhysicalMaterial
              color={spec.body}
              roughness={0.27}
              metalness={0.24}
              clearcoat={0.72}
              clearcoatRoughness={0.2}
              emissive={spec.accent}
              emissiveIntensity={0.09}
              flatShading
            />
          </mesh>

          <lineSegments geometry={edges}>
            <lineBasicMaterial color={spec.accent} transparent opacity={0.95} />
          </lineSegments>

          {spec.faces.map((face) => (
            <mesh
              key={face.value}
              geometry={face.geometry}
              position={[face.position.x, face.position.y, face.position.z]}
              rotation={face.rotation}
            >
              <meshBasicMaterial
                map={numberTexture(
                  spec.id,
                  face.value,
                  face.polygonSides,
                  spec.accent,
                  spec.body,
                  face.textureOutline,
                  face.numberPositions,
                )}
                transparent
                depthWrite={false}
                toneMapped={false}
              />
            </mesh>
          ))}
        </group>
      </group>
    </>
  )
}
