import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { DICE, DIE_ORDER, type DieId, type SpinRequest } from './dice'
import { Die } from './components/Die'

type Phase = 'idle' | 'spinning' | 'result'

const randomDir = () => (Math.random() < 0.5 ? -1 : 1)

export default function App() {
  const [dieId, setDieId] = useState<DieId>('d20')
  const [phase, setPhase] = useState<Phase>('idle')
  const [result, setResult] = useState<number | null>(null)
  const [spin, setSpin] = useState<SpinRequest | null>(null)
  const [copied, setCopied] = useState(false)
  const [announcement, setAnnouncement] = useState('')

  const phaseRef = useRef<Phase>('idle')
  const tokenRef = useRef(0)
  const reduce = useReducedMotion() ?? false
  const spec = DICE[dieId]

  const enterPhase = (next: Phase) => {
    phaseRef.current = next
    setPhase(next)
  }

  /** Sorteia o valor ANTES da animação — a física termina na face sorteada. */
  const roll = useCallback(
    (power = 1.1, dir = randomDir()) => {
      if (phaseRef.current === 'spinning') return
      const dice = DICE[dieId]
      const value = 1 + Math.floor(Math.random() * dice.sides)
      tokenRef.current += 1
      setResult(null)
      setCopied(false)
      phaseRef.current = 'spinning'
      setPhase('spinning')
      setSpin({ token: tokenRef.current, value, sides: dice.sides, power, dir })
    },
    [dieId],
  )

  const handleLand = useCallback(
    (value: number) => {
      phaseRef.current = 'result'
      setPhase('result')
      setResult(value)
      setSpin(null)
      setAnnouncement(`Resultado: ${value} no ${dieId}.`)
    },
    [dieId],
  )

  const handleInterrupt = () => {
    if (phaseRef.current !== 'spinning') return
    enterPhase('idle')
    setSpin(null)
  }

  const handleSelect = (id: DieId) => {
    if (id === dieId) return
    setDieId(id)
    setResult(null)
    setSpin(null)
    setCopied(false)
    setAnnouncement('')
    enterPhase('idle')
  }

  const resultText = result !== null ? `${dieId} → ${result}` : ''

  const copyResult = useCallback(async () => {
    if (!resultText) return
    try {
      await navigator.clipboard.writeText(`🎲 ${resultText}`)
      setCopied(true)
    } catch {
      /* clipboard bloqueado pelo navegador */
    }
  }, [resultText])

  const shareResult = async () => {
    if (!resultText) return
    const share = navigator.share?.bind(navigator)
    if (share) {
      try {
        await share({ title: 'Rolagem de dados', text: `🎲 ${resultText}` })
        return
      } catch {
        return // o usuário cancelou o compartilhamento
      }
    }
    await copyResult()
  }

  useEffect(() => {
    if (!copied) return
    const timeout = window.setTimeout(() => setCopied(false), 1800)
    return () => window.clearTimeout(timeout)
  }, [copied])

  // Espaço / Enter rolam, exceto quando um botão já tem o foco.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code !== 'Space' && event.code !== 'Enter') return
      if (event.repeat) return
      const target = event.target as HTMLElement | null
      if (target?.closest('button')) return
      event.preventDefault()
      roll()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [roll])

  return (
    <div className="app" style={{ '--accent': spec.accent } as CSSProperties}>
      <header className="topbar">
        <span className="brand">
          <span className="brand-dot" aria-hidden="true" />
          dados
        </span>
        <span className="meta">
          {dieId} · {spec.sides} lados
        </span>
      </header>

      <main className="center">
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.div
            key={dieId}
            className="die-slot"
            initial={{ opacity: 0, scale: 0.84, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.88, y: -6 }}
            transition={
              reduce
                ? { duration: 0.12 }
                : { type: 'spring', stiffness: 280, damping: 26, mass: 0.9 }
            }
          >
            <Die
              spec={spec}
              spin={spin}
              settled={phase === 'result'}
              onRoll={roll}
              onLand={handleLand}
              onInterrupt={handleInterrupt}
            />
          </motion.div>
        </AnimatePresence>

        <div className="info">
          <AnimatePresence mode="wait" initial={false}>
            {phase === 'spinning' ? (
              <motion.p
                key="spinning"
                className="hint"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.18 }}
              >
                <span className="spinner" aria-hidden="true" />
                girando…
              </motion.p>
            ) : phase === 'result' && result !== null ? (
              <motion.div
                key={`result-${result}`}
                className="result"
                initial={{ opacity: 0, y: 10, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -8, scale: 0.98 }}
                transition={{ type: 'spring', stiffness: 340, damping: 26 }}
              >
                <span className="result-dot" aria-hidden="true" />
                <span className="result-text">
                  <strong>{result}</strong> no {dieId}
                </span>
                <div className="result-actions">
                  <button type="button" className="btn btn-primary" onClick={() => roll()}>
                    Rolar de novo
                  </button>
                  <button
                    type="button"
                    className="btn btn-icon"
                    onClick={copyResult}
                    aria-label={copied ? 'Resultado copiado' : 'Copiar resultado'}
                    title={copied ? 'Copiado!' : 'Copiar resultado'}
                  >
                    {copied ? <CheckIcon /> : <CopyIcon />}
                  </button>
                  <button
                    type="button"
                    className="btn btn-icon"
                    onClick={shareResult}
                    aria-label="Compartilhar resultado"
                    title="Compartilhar resultado"
                  >
                    <ShareIcon />
                  </button>
                </div>
              </motion.div>
            ) : (
              <motion.p
                key="hint"
                className="hint"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.18 }}
              >
                Arraste ou clique no dado
                <kbd>espaço</kbd>
              </motion.p>
            )}
          </AnimatePresence>
        </div>
      </main>

      <footer className="footer">
        <div className="selector" role="radiogroup" aria-label="Tipo de dado">
          {DIE_ORDER.map((id) => {
            const active = id === dieId
            return (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={active}
                tabIndex={active ? 0 : -1}
                onClick={() => handleSelect(id)}
              >
                {active && (
                  <motion.span
                    layoutId="die-pill"
                    className="pill"
                    style={{ background: DICE[id].accent }}
                    transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                  />
                )}
                <span className="pill-label">{id}</span>
              </button>
            )
          })}
        </div>
      </footer>

      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>
    </div>
  )
}

function CopyIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" aria-hidden="true">
      <rect x="9" y="9" width="11" height="11" rx="2.5" stroke="currentColor" strokeWidth="1.7" />
      <path
        d="M15 6.5V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h.5"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
    </svg>
  )
}

function CheckIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" aria-hidden="true">
      <path
        d="m5 12.5 4.5 4.5L19 7"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function ShareIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" aria-hidden="true">
      <circle cx="12" cy="5.5" r="2.6" stroke="currentColor" strokeWidth="1.7" />
      <circle cx="5.5" cy="17" r="2.6" stroke="currentColor" strokeWidth="1.7" />
      <circle cx="18.5" cy="17" r="2.6" stroke="currentColor" strokeWidth="1.7" />
      <path d="m10.3 7.8-3 6.6M13.7 7.8l3 6.6M8.1 17h7.8" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  )
}
