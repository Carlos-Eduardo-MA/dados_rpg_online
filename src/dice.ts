/**
 * Dados 3D reais.
 *
 * Cada sólido é construído no Three.js a partir de uma geometria de faces
 * planas, e as faces são extraídas da própria malha (normal, centro, aresta)
 * para: posicionar os numerais e calcular a rotação final que coloca a face
 * sorteada de frente para a câmera.
 */

import {
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  DodecahedronGeometry,
  Euler,
  Float32BufferAttribute,
  IcosahedronGeometry,
  Matrix4,
  OctahedronGeometry,
  Quaternion,
  SRGBColorSpace,
  TetrahedronGeometry,
  Vector3,
} from 'three'

export type DieId = 'd4' | 'd6' | 'd8' | 'd10' | 'd12' | 'd20'

export interface DieFace {
  value: number
  normal: Vector3
  /** Centro da face já deslocado para fora, onde o numeral é desenhado. */
  position: Vector3
  /** Orientação do plano do numeral (X→direita da face, Y→cima, Z→normal). */
  quaternion: Quaternion
  /** A mesma orientação em Euler XYZ, formato que o R3F aplica direto. */
  rotation: [number, number, number]
  /** Rotação do dado que traz esta face para a câmera, com o numeral em pé. */
  landing: Quaternion
  polygonSides: number
  geometry: BufferGeometry
  textureOutline: [number, number][]
  numberPositions?: { value: number; x: number; y: number; rotation: number }[]
  vertexLandings?: Map<number, Quaternion>
}

export interface DieSpec {
  id: DieId
  sides: number
  accent: string
  body: string
  geometry: BufferGeometry
  faces: DieFace[]
  resultLandings?: Map<number, Quaternion>
  /** Inclinação de câmera [pitch, yaw] que revela o volume do sólido. */
  tilt: [number, number]
}

export interface SpinRequest {
  token: number
  value: number
  sides: number
  power: number
  dir: number
}

interface RawFace {
  normal: Vector3
  center: Vector3
  points: Vector3[]
}

/** Agrupa os triângulos da malha em faces planas (o dodecaedro tem pentágonos). */
function extractFaces(geometry: BufferGeometry): RawFace[] {
  const position = geometry.getAttribute('position')
  const index = geometry.getIndex()
  const groups = new Map<string, { normal: Vector3; triangles: Vector3[][] }>()

  const a = new Vector3()
  const b = new Vector3()
  const c = new Vector3()

  const count = index ? index.count : position.count
  for (let i = 0; i < count; i += 3) {
    a.fromBufferAttribute(position, index ? index.getX(i) : i)
    b.fromBufferAttribute(position, index ? index.getX(i + 1) : i + 1)
    c.fromBufferAttribute(position, index ? index.getX(i + 2) : i + 2)

    const normal = new Vector3()
      .crossVectors(new Vector3().subVectors(b, a), new Vector3().subVectors(c, a))
      .normalize()

    // Garante normal para fora (o sólido é convexo e centrado na origem).
    if (normal.dot(new Vector3().addVectors(a, b).add(c)) < 0) normal.negate()

    // Arredonda matando o -0 (senão a mesma normal cai em duas chaves).
    const key = [normal.x, normal.y, normal.z]
      .map((value) => (Math.round(value * 100) / 100 + 0).toFixed(2))
      .join('|')
    const entry = groups.get(key)
    const triangle = [a.clone(), b.clone(), c.clone()]
    if (entry) entry.triangles.push(triangle)
    else groups.set(key, { normal, triangles: [triangle] })
  }

  return [...groups.values()].map(({ normal, triangles }) => {
    const center = new Vector3()
    let area = 0

    for (const [p0, p1, p2] of triangles) {
      const cross = new Vector3().crossVectors(
        new Vector3().subVectors(p1, p0),
        new Vector3().subVectors(p2, p0),
      )
      const triangleArea = cross.length() / 2
      center.addScaledVector(
        new Vector3().add(p0).add(p1).add(p2).divideScalar(3),
        triangleArea,
      )
      area += triangleArea
    }
    center.divideScalar(area)

    const points: Vector3[] = []
    for (const triangle of triangles) {
      for (const point of triangle) {
        if (!points.some((existing) => existing.distanceToSquared(point) < 1e-8)) {
          points.push(point)
        }
      }
    }

    return { normal, center, points }
  })
}

/** Ordena os vértices no plano da face (evita arestas cruzadas no meio). */
function ordered(points: Vector3[], center: Vector3, normal: Vector3): Vector3[] {
  const reference = Math.abs(normal.x) < 0.9 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0)
  const u = new Vector3().crossVectors(reference, normal).normalize()
  const v = new Vector3().crossVectors(normal, u).normalize()
  const angle = (point: Vector3) => {
    const local = new Vector3().subVectors(point, center)
    return Math.atan2(local.dot(v), local.dot(u))
  }
  return [...points].sort((a, b) => angle(a) - angle(b))
}

const TAU = Math.PI * 2
const Z_AXIS = new Vector3(0, 0, 1)

function vertexKey(point: Vector3): string {
  return [point.x, point.y, point.z].map((value) => value.toFixed(5)).join('|')
}

function faceOverlayGeometry(points: [number, number][], textureScale: number): BufferGeometry {
  const positions: number[] = []
  const uvs: number[] = []
  const indices: number[] = []

  for (const [x, y] of points) {
    positions.push(x, y, 0)
    uvs.push(0.5 + (x * textureScale) / 512, 0.5 + (y * textureScale) / 512)
  }
  for (let i = 1; i < points.length - 1; i++) indices.push(0, i, i + 1)

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return geometry
}

function buildFaces(raw: RawFace[], sides: number): DieFace[] {
  const values = new Array<number>(raw.length).fill(0)
  let next = 1
  const d4Vertices = new Map<string, number>()

  if (sides === 4) {
    const vertices: Vector3[] = []
    for (const face of raw) {
      for (const point of face.points) {
        if (!vertices.some((existing) => existing.distanceToSquared(point) < 1e-8)) {
          vertices.push(point)
        }
      }
    }
    vertices
      .sort((a, b) => b.y - a.y || a.x - b.x || a.z - b.z)
      .forEach((point, index) => d4Vertices.set(vertexKey(point), index + 1))
  }

  // Faces opostas somam sides + 1 (como em dados físicos).
  for (let i = 0; i < raw.length; i++) {
    if (values[i]) continue
    const opposite = raw.findIndex(
      (face, j) => j !== i && !values[j] && face.normal.dot(raw[i].normal) < -0.995,
    )
    if (opposite >= 0) {
      values[i] = next
      values[opposite] = sides + 1 - next
      next += 1
    } else {
      values[i] = next
      next += 1
    }
  }

  return raw.map((face, index) => {
    const ring = ordered(face.points, face.center, face.normal)
    const up = new Vector3()
    if (sides === 4) {
      const top = face.points.reduce((highest, point) =>
        point.y > highest.y || (point.y === highest.y && point.x > highest.x) ? point : highest,
      )
      up.subVectors(top, face.center)
      up.addScaledVector(face.normal, -up.dot(face.normal))
    } else {
      // Projeta um eixo global no plano para manter os numerais consistentes.
      // Faces quase horizontais usam -Z como "cima" visto pela câmera.
      const horizontal = Math.abs(face.normal.y) > 0.9
      const candidates = horizontal
        ? [new Vector3(0, 0, 1), new Vector3(1, 0, 0)]
        : [new Vector3(0, 1, 0), new Vector3(1, 0, 0), new Vector3(0, 0, 1)]
      for (const axis of candidates) {
        up.copy(axis).addScaledVector(face.normal, -axis.dot(face.normal))
        if (up.lengthSq() > 0.04) break
      }
    }
    up.normalize()

    const right = new Vector3().crossVectors(up, face.normal).normalize()
    const basis = new Matrix4().makeBasis(right, up, face.normal)
    const quaternion = new Quaternion().setFromRotationMatrix(basis)

    // Face para a câmera (Z) e numeral em pé (giro no plano da tela).
    const toCamera = new Quaternion().setFromRotationMatrix(basis.clone().invert())
    const worldUp = up.clone().applyQuaternion(toCamera)
    const twist = Math.PI / 2 - Math.atan2(worldUp.y, worldUp.x)
    const landing = new Quaternion().setFromAxisAngle(Z_AXIS, twist).multiply(toCamera)

    const euler = new Euler().setFromQuaternion(quaternion, 'XYZ')
    const facePoints = ring.map((point) => {
      const local = new Vector3().subVectors(point, face.center)
      return {
        point,
        x: local.dot(right),
        y: local.dot(up),
      }
    })
    const area = facePoints.reduce((sum, point, i) => {
      const nextPoint = facePoints[(i + 1) % facePoints.length]
      return sum + point.x * nextPoint.y - nextPoint.x * point.y
    }, 0)
    if (area < 0) facePoints.reverse()

    const polygon = facePoints.map(({ x, y }) => [x, y] as [number, number])
    const maxExtent = Math.max(...polygon.map(([x, y]) => Math.max(Math.abs(x), Math.abs(y))))
    const textureScale = 256 / maxExtent
    const textureOutline = polygon.map(([x, y]) => [
      x * textureScale,
      -y * textureScale,
    ] as [number, number])

    let numberPositions: DieFace['numberPositions']
    let vertexLandings: DieFace['vertexLandings']
    if (sides === 4) {
      numberPositions = facePoints.map(({ point, x, y }) => {
        const vertexValue = d4Vertices.get(vertexKey(point))!
        const insetX = x * 0.28
        const insetY = y * 0.28
        const rotation = Math.atan2(x, y)
        return {
          value: vertexValue,
          x: insetX * textureScale,
          y: -insetY * textureScale,
          rotation,
        }
      })

      vertexLandings = new Map()
      for (const { point } of facePoints) {
        const vertexUp = new Vector3().subVectors(point, face.center)
        vertexUp.addScaledVector(face.normal, -vertexUp.dot(face.normal)).normalize()
        const vertexRight = new Vector3().crossVectors(vertexUp, face.normal).normalize()
        const vertexBasis = new Matrix4().makeBasis(vertexRight, vertexUp, face.normal)
        const vertexValue = d4Vertices.get(vertexKey(point))!
        vertexLandings.set(
          vertexValue,
          new Quaternion().setFromRotationMatrix(vertexBasis.invert()),
        )
      }
    }

    return {
      value: values[index],
      normal: face.normal,
      position: face.center.clone().addScaledVector(face.normal, 0.008),
      quaternion,
      rotation: [euler.x, euler.y, euler.z],
      landing,
      polygonSides: ring.length,
      geometry: faceOverlayGeometry(polygon, textureScale),
      textureOutline,
      numberPositions,
      vertexLandings,
    }
  })
}

function normalize(geometry: BufferGeometry, radius = 1.12): BufferGeometry {
  geometry.computeBoundingSphere()
  const current = geometry.boundingSphere?.radius ?? 1
  geometry.scale(radius / current, radius / current, radius / current)
  return geometry
}

/** d10: bipirâmide pentagonal — 10 faces triangulares planas. */
function pentagonalBipyramid(radius = 1): BufferGeometry {
  const ring = radius * 0.92
  const apex = radius * 1.05
  const top = new Vector3(0, apex, 0)
  const bottom = new Vector3(0, -apex, 0)
  const equator = Array.from({ length: 5 }, (_, i) => {
    const angle = (i * 72 * Math.PI) / 180
    return new Vector3(Math.cos(angle) * ring, 0, Math.sin(angle) * ring)
  })

  const positions: number[] = []
  const pushTriangle = (p0: Vector3, p1: Vector3, p2: Vector3) => {
    // Winding para fora (sólido convexo centrado na origem).
    const normal = new Vector3().crossVectors(
      new Vector3().subVectors(p1, p0),
      new Vector3().subVectors(p2, p0),
    )
    if (normal.dot(new Vector3().addVectors(p0, p1).add(p2)) < 0) {
      positions.push(p0.x, p0.y, p0.z, p2.x, p2.y, p2.z, p1.x, p1.y, p1.z)
    } else {
      positions.push(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z, p2.x, p2.y, p2.z)
    }
  }

  for (let i = 0; i < 5; i++) {
    const current = equator[i]
    const next = equator[(i + 1) % 5]
    pushTriangle(top, current, next)
    pushTriangle(bottom, next, current)
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.computeVertexNormals()
  return geometry
}

function makeSpec(
  id: DieId,
  sides: number,
  accent: string,
  body: string,
  geometry: BufferGeometry,
  scale = 1,
  tilt: [number, number] = [0.26, -0.34],
): DieSpec {
  const solid = normalize(geometry)
  // O cubo visto de frente ocupa bem menos que um sólido arredondado.
  if (scale !== 1) solid.scale(scale, scale, scale)
  const rawFaces = extractFaces(solid)
  const faces = buildFaces(rawFaces, sides)
  const resultLandings = sides === 4 ? new Map<number, Quaternion>() : undefined
  if (resultLandings) {
    for (const face of faces) {
      face.vertexLandings?.forEach((landing, value) => {
        if (!resultLandings.has(value)) resultLandings.set(value, landing)
      })
    }
  }
  return {
    id,
    sides,
    accent,
    body,
    geometry: solid,
    faces,
    resultLandings,
    tilt,
  }
}

export const DICE: Record<DieId, DieSpec> = {
  d4: makeSpec('d4', 4, '#ff5c70', '#8f2032', new TetrahedronGeometry(1), 1, [0.46, -0.58]),
  d6: makeSpec('d6', 6, '#ffcb55', '#996313', new BoxGeometry(1.42, 1.42, 1.42), 1, [0.4, -0.52]),
  d8: makeSpec('d8', 8, '#36f0cf', '#08786c', new OctahedronGeometry(1), 1.04, [0.34, -0.44]),
  d10: makeSpec('d10', 10, '#5cb8ff', '#174c98', pentagonalBipyramid(1), 1.08, [0.3, -0.4]),
  d12: makeSpec('d12', 12, '#b78aff', '#57309b', new DodecahedronGeometry(1)),
  d20: makeSpec('d20', 20, '#ff7fb8', '#922450', new IcosahedronGeometry(1)),
}

export const DIE_ORDER: DieId[] = ['d4', 'd6', 'd8', 'd10', 'd12', 'd20']

/** Euler que mostra a face sorteada ou, no d4, o vértice com o resultado. */
export function landingEuler(spec: DieSpec, value: number): [number, number, number] {
  const face = spec.faces.find((item) => item.value === value) ?? spec.faces[0]
  const tilt = new Quaternion().setFromEuler(new Euler(spec.tilt[0], spec.tilt[1], 0, 'XYZ'))
  const landing = tilt.invert().multiply(spec.resultLandings?.get(value) ?? face.landing)
  const euler = new Euler().setFromQuaternion(landing, 'XYZ')
  return [euler.x, euler.y, euler.z]
}

const textures = new Map<string, CanvasTexture>()

function traceInsetPolygon(
  context: CanvasRenderingContext2D,
  points: [number, number][],
  scale: number,
) {
  const centerX = points.reduce((sum, [x]) => sum + x, 0) / points.length
  const centerY = points.reduce((sum, [, y]) => sum + y, 0) / points.length
  context.beginPath()
  for (let i = 0; i < points.length; i++) {
    const [x, y] = points[i]
    const insetX = centerX + (x - centerX) * scale
    const insetY = centerY + (y - centerY) * scale
    if (i === 0) context.moveTo(insetX, insetY)
    else context.lineTo(insetX, insetY)
  }
  context.closePath()
}

function polygonInradius(points: [number, number][]): number {
  let inradius = Infinity
  for (let i = 0; i < points.length; i++) {
    const [x1, y1] = points[i]
    const [x2, y2] = points[(i + 1) % points.length]
    const edgeX = x2 - x1
    const edgeY = y2 - y1
    const distance = Math.abs(edgeX * y1 - edgeY * x1) / Math.hypot(edgeX, edgeY)
    inradius = Math.min(inradius, distance)
  }
  return inradius
}

/** Ornamento em tons do próprio dado, adaptado ao polígono da face. */
export function numberTexture(
  dieId: DieId,
  value: number,
  polygonSides: number,
  accent: string,
  body: string,
  outline: [number, number][],
  numberPositions?: { value: number; x: number; y: number; rotation: number }[],
): CanvasTexture {
  const positionsKey = numberPositions?.map(({ value: n, x, y, rotation }) => `${n}:${x}:${y}:${rotation}`).join(',') ?? ''
  const outlineKey = outline.map(([x, y]) => `${x}:${y}`).join(',')
  const key = `${dieId}:${polygonSides}:${value}:${accent}:${body}:${outlineKey}:${positionsKey}`
  const cached = textures.get(key)
  if (cached) return cached

  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 512
  const context = canvas.getContext('2d')!
  context.translate(256, 256)
  context.lineJoin = 'round'
  context.lineCap = 'round'

  const accentColor = accent
  const highlight = '#fff0c2'
  const darkAccent = body
  const faceInradius = polygonInradius(outline)
  // Mantém o d12 como referência e reduz o medalhão em faces menores.
  const medallionScale = dieId === 'd10' || dieId === 'd20' ? 0.46 : 0.42
  const medallionRadius = polygonSides === 5
    ? 95
    : Math.min(116, faceInradius * medallionScale, faceInradius * 0.83 - 22)
  const labelRadius = numberPositions
    ? Math.min(44, faceInradius * 0.35)
    : Math.min(36, faceInradius * 0.3)

  for (const [scale, color, width] of [
    [0.98, darkAccent, 10],
    [0.91, accentColor, 4],
    [0.83, darkAccent, 2],
  ] as const) {
    traceInsetPolygon(context, outline, scale)
    context.strokeStyle = color
    context.lineWidth = width
    context.stroke()
  }

  const centerX = outline.reduce((sum, [x]) => sum + x, 0) / outline.length
  const centerY = outline.reduce((sum, [, y]) => sum + y, 0) / outline.length
  for (const [x, y] of outline) {
    const insetX = centerX + (x - centerX) * 0.88
    const insetY = centerY + (y - centerY) * 0.88
    context.beginPath()
    context.arc(insetX, insetY, 8, 0, TAU)
    context.fillStyle = darkAccent
    context.fill()
    context.beginPath()
    context.arc(insetX, insetY, 4, 0, TAU)
    context.fillStyle = highlight
    context.fill()
  }

  if (numberPositions) {
    for (const position of numberPositions) {
      context.beginPath()
      context.arc(position.x, position.y, labelRadius, 0, TAU)
      context.fillStyle = 'rgba(0, 0, 0, 0.38)'
      context.fill()
      context.strokeStyle = darkAccent
      context.lineWidth = Math.max(3, labelRadius * 0.14)
      context.stroke()
      context.beginPath()
      context.arc(position.x, position.y, labelRadius * 0.84, 0, TAU)
      context.strokeStyle = accentColor
      context.lineWidth = Math.max(2, labelRadius * 0.07)
      context.stroke()
      context.beginPath()
      context.arc(position.x, position.y, labelRadius * 0.62, 0, TAU)
      context.strokeStyle = darkAccent
      context.lineWidth = Math.max(1, labelRadius * 0.05)
      context.stroke()

      for (let i = 0; i < 12; i++) {
        const angle = (i * TAU) / 12
        const inner = labelRadius * 0.8
        const outer = inner - labelRadius * (i % 3 === 0 ? 0.12 : 0.07)
        context.beginPath()
        context.moveTo(position.x + Math.cos(angle) * inner, position.y + Math.sin(angle) * inner)
        context.lineTo(position.x + Math.cos(angle) * outer, position.y + Math.sin(angle) * outer)
        context.strokeStyle = accentColor
        context.lineWidth = Math.max(1, labelRadius * 0.04)
        context.stroke()
      }

      context.save()
      context.translate(position.x, position.y)
      context.rotate(position.rotation)
      context.textAlign = 'center'
      context.textBaseline = 'middle'
      context.font = `bold ${Math.round(labelRadius * 1.4)}px Georgia, 'Times New Roman', serif`
      context.shadowColor = 'rgba(0, 0, 0, 0.85)'
      context.shadowBlur = 6
      context.shadowOffsetY = 2
      context.lineWidth = 4
      context.strokeStyle = '#422b0b'
      context.strokeText(String(position.value), 0, 2)
      context.fillStyle = highlight
      context.fillText(String(position.value), 0, 0)
      context.restore()
    }
  } else {
    context.beginPath()
    context.arc(0, 0, medallionRadius + 10, 0, TAU)
    context.fillStyle = 'rgba(0, 0, 0, 0.38)'
    context.fill()
    context.strokeStyle = darkAccent
    context.lineWidth = 8
    context.stroke()
    context.beginPath()
    context.arc(0, 0, medallionRadius, 0, TAU)
    context.strokeStyle = accentColor
    context.lineWidth = 4
    context.stroke()
    context.beginPath()
    context.arc(0, 0, medallionRadius - 12, 0, TAU)
    context.strokeStyle = darkAccent
    context.lineWidth = 2
    context.stroke()

    const tickCount = 12
    for (let i = 0; i < tickCount; i++) {
      const angle = (i * TAU) / tickCount
      const inner = medallionRadius - 8
      const outer = inner - (i % 3 === 0 ? 14 : 7)
      context.beginPath()
      context.moveTo(Math.cos(angle) * inner, Math.sin(angle) * inner)
      context.lineTo(Math.cos(angle) * outer, Math.sin(angle) * outer)
      context.strokeStyle = accentColor
      context.lineWidth = i % 3 === 0 ? 3 : 2
      context.stroke()
    }
  }

  if (!numberPositions) {
    const text = String(value)
    let size = Math.min(148, medallionRadius * 1.28)
    const minSize = Math.max(32, medallionRadius * 0.6)
    const font = (px: number) => `bold ${px}px Georgia, 'Times New Roman', serif`
    context.font = font(size)
    while (context.measureText(text).width > medallionRadius * 1.35 && size > minSize) {
      size -= 4
      context.font = font(size)
    }

    context.textAlign = 'center'
    context.textBaseline = 'middle'
    context.shadowColor = 'rgba(0, 0, 0, 0.85)'
    context.shadowBlur = 7
    context.shadowOffsetY = 3
    context.lineWidth = 5
    context.strokeStyle = '#422b0b'
    context.strokeText(text, 0, 3)
    context.fillStyle = highlight
    context.fillText(text, 0, 0)
  }

  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.anisotropy = 8
  textures.set(key, texture)
  return texture
}
