import { useEffect, useMemo, useState } from 'react'
import { Badge, Button, Card, FootnoteMark, FootnoteText } from './ui.jsx'
import { useLocale } from '../i18n/LocaleContext.jsx'

/* --------------------------------------------------------------------------
   Simulator — predicciones del modelo real, servidas desde una rejilla.

   No hay backend y no se descarga el modelo. Lo que viaja al navegador son las
   respuestas ya calculadas para cada combinacion que el usuario puede elegir
   (scripts/build_simulator_grid.py). Eso tiene una consecuencia util ademas de
   la tecnica: **nadie puede sondear el modelo**. Sin un endpoint al que
   preguntar, no hay forma de hacerle miles de consultas para reconstruir la
   quimica que aprendio.

   El precio es que la rejilla cuantiza: los controles saltan entre los pasos
   precalculados en vez de moverse de forma continua. Se dice en pantalla.

   Los ejes no salen del rango observado en el laboratorio. Dejar pedir 200 C
   cuando el historico llega a 160 seria invitar al modelo a extrapolar y
   presentar el resultado como si valiera lo mismo.

   Valores recortados a proposito (scripts/proteger_rejilla_simulador.py):
   la rejilla publica trae las probabilidades en pasos del 5 % y los metales
   con seudonimo ("Metal A"...), en orden barajado. El recorte esta en los
   DATOS, no aqui: redondear solo al pintar dejaria el valor exacto en el JSON
   que cualquiera puede descargar. Esta pantalla solo lo dice, con la daga †
   y la nota al pie.
   -------------------------------------------------------------------------- */

const TXT = {
  en: {
    axis: {
      temp_target_c: 'Target temperature',
      time_hours: 'Reaction time',
      lm_ratio: 'Ligand : metal ratio',
      mod_carboxylic_mmol: 'Carboxylic modulator',
    },
    cls: { AMORFO: 'Amorphous solid', INCIPIENTE: 'Incipient / mixed', CRISTALINO: 'Pure crystalline phase' },
    failed: 'The prediction grid could not be loaded, so the simulator is unavailable right now.',
    loading: 'Loading the prediction grid…',
    realTitle: 'These are real predictions.',
    realBody1: ' They come from ',
    realBody2:
      ', the Random Forest in the model registry, evaluated ahead of time over every combination below. The controls step between precomputed values rather than sliding continuously, and they stop at the limits actually explored in the laboratory — asking the model about 200 °C when the record ends at 160 would be extrapolation dressed as a prediction.',
    conditions: 'Conditions',
    metal: 'Metal centre',
    metalNote:
      'Each metal starts from the median real synthesis made with it, so everything not exposed here — the ligand, the solvents, the volumes — stays chemically plausible instead of being an average of incompatible recipes. The metals carry pseudonyms and the ligand is not shown at all.',
    reset: 'Reset',
    outcome: 'Predicted outcome',
    explain:
      'A classifier never returns just a label: it returns one probability per class, and the label is simply the largest. When two bars are close, the model is guessing — and those are exactly the syntheses worth running next.',
    markLabel: 'Why these values are approximate',
    note: (
      <>
        <strong>Deliberately coarse.</strong> Probabilities are rounded to steps of 5 % and the metals are
        shown under pseudonyms, in shuffled order. The results come from unpublished laboratory work, and
        the full-resolution grid would let anyone read them back. The trends are the model's own; only the
        fine detail is withheld.
      </>
    ),
  },
  es: {
    axis: {
      temp_target_c: 'Temperatura objetivo',
      time_hours: 'Tiempo de reacción',
      lm_ratio: 'Relación ligando : metal',
      mod_carboxylic_mmol: 'Modulador carboxílico',
    },
    cls: { AMORFO: 'Sólido amorfo', INCIPIENTE: 'Incipiente / mezcla', CRISTALINO: 'Fase cristalina pura' },
    failed: 'No se ha podido cargar la rejilla de predicciones, así que el simulador no está disponible ahora mismo.',
    loading: 'Cargando la rejilla de predicciones…',
    realTitle: 'Son predicciones reales.',
    realBody1: ' Salen de ',
    realBody2:
      ', el Random Forest del registro de modelos, calculado de antemano para cada combinación de abajo. Los controles saltan entre valores precalculados en vez de deslizarse de forma continua, y se detienen en los límites que de verdad se exploraron en el laboratorio: preguntarle al modelo por 200 °C cuando el registro acaba en 160 sería una extrapolación disfrazada de predicción.',
    conditions: 'Condiciones',
    metal: 'Centro metálico',
    metalNote:
      'Cada metal parte de la síntesis real mediana hecha con él, así que todo lo que aquí no se expone (el ligando, los disolventes, los volúmenes) sigue siendo químicamente plausible y no una media de recetas incompatibles. Los metales llevan seudónimo y el ligando no se muestra.',
    reset: 'Restablecer',
    outcome: 'Resultado predicho',
    explain:
      'Un clasificador nunca devuelve solo una etiqueta: devuelve una probabilidad por clase, y la etiqueta es simplemente la mayor. Cuando dos barras están cerca, el modelo está dudando, y esas son justo las síntesis que vale la pena hacer a continuación.',
    markLabel: 'Por qué estos valores son aproximados',
    note: (
      <>
        <strong>Recortado a propósito.</strong> Las probabilidades están redondeadas a pasos del 5 % y los
        metales aparecen con seudónimo, en orden barajado. Los resultados proceden de trabajo de laboratorio
        sin publicar, y la rejilla a resolución completa permitiría leerlos tal cual. Las tendencias son las
        del modelo; solo se reserva el detalle fino.
      </>
    ),
  },
}

const UNIT = { temp_target_c: '°C', time_hours: 'h', lm_ratio: '', mod_carboxylic_mmol: 'mmol' }

const TONE = { AMORFO: 'amorphous', INCIPIENTE: 'incipient', CRISTALINO: 'pure' }

function decode(base64) {
  const bin = atob(base64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

function lookup(grid, bytes, metalIdx, idx) {
  // Orden C: metal, luego cada eje en el orden declarado.
  const axisKeys = grid.axisOrder.slice(1)
  let flat = metalIdx
  for (let a = 0; a < axisKeys.length; a++) {
    flat = flat * grid.axes[axisKeys[a]].length + idx[a]
  }
  const o = flat * 3
  const raw = [bytes[o], bytes[o + 1], bytes[o + 2]]
  const sum = raw[0] + raw[1] + raw[2] || 1
  return raw.map((v) => v / sum)
}

function StepSlider({ axis, text, values, index, onChange }) {
  const l = { text, unit: UNIT[axis] }
  return (
    <label className="block">
      <span className="flex justify-between text-xs uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
        {l.text}
        <span className="mono" style={{ color: 'var(--accent-primary)' }}>
          {values[index]} {l.unit}
        </span>
      </span>
      <input
        type="range"
        min={0}
        max={values.length - 1}
        step={1}
        value={index}
        onChange={(e) => onChange(Number(e.target.value))}
        className="mt-2 w-full"
        style={{ accentColor: 'var(--accent-primary)' }}
        aria-valuetext={`${values[index]} ${l.unit}`}
      />
      <span className="mono flex justify-between text-[10px]" style={{ color: 'var(--text-muted)' }}>
        <span>{values[0]}</span>
        <span>{values[values.length - 1]}</span>
      </span>
    </label>
  )
}

export default function Simulator() {
  const T = TXT[useLocale()] ?? TXT.en
  const [grid, setGrid] = useState(null)
  const [bytes, setBytes] = useState(null)
  const [failed, setFailed] = useState(false)
  const [metal, setMetal] = useState(0)
  const [idx, setIdx] = useState(null)

  // La rejilla se descarga al entrar a esta pantalla, no con el resto de la
  // aplicacion: son 152 KB que solo necesita quien abre el simulador.
  useEffect(() => {
    let alive = true
    fetch('/data/simulator_grid.json')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status))))
      .then((g) => {
        if (!alive) return
        setGrid(g)
        setBytes(decode(g.data))
        setMetal(0)
        setIdx(g.axisOrder.slice(1).map((a) => Math.floor(g.axes[a].length / 2)))
      })
      .catch(() => alive && setFailed(true))
    return () => {
      alive = false
    }
  }, [])

  const probs = useMemo(
    () => (grid && bytes && idx ? lookup(grid, bytes, metal, idx) : null),
    [grid, bytes, metal, idx],
  )

  if (failed) {
    return (
      <Card>
        <p style={{ color: 'var(--status-amorphous)' }}>
          {T.failed}
        </p>
      </Card>
    )
  }

  if (!grid || !probs) {
    return (
      <Card>
        <p style={{ color: 'var(--text-muted)' }}>{T.loading}</p>
      </Card>
    )
  }

  const AXIS_KEYS = grid.axisOrder.slice(1)
  const GRID = grid
  const defaults = AXIS_KEYS.map((a) => Math.floor(grid.axes[a].length / 2))
  const best = probs.indexOf(Math.max(...probs))
  const klass = GRID.classes[best]
  const ui = { tone: TONE[klass], text: T.cls[klass] }
  const pct = Math.round(probs[best] * 100)

  const setAxis = (a, v) => setIdx((s) => s.map((x, i) => (i === a ? v : x)))

  return (
    <div className="flex flex-col gap-4">
      <div
        className="rounded-[var(--radius-card)] p-4 text-sm"
        style={{ border: '2px solid var(--accent-tertiary)', color: 'var(--text-secondary)' }}
      >
        <strong style={{ color: 'var(--text-primary)' }}>{T.realTitle}</strong>
        {T.realBody1}
        <code>{GRID.model}</code>
        {T.realBody2}
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_1fr]">
        <Card>
          <h3 className="text-base uppercase tracking-wider">{T.conditions}</h3>

          <div className="mt-4">
            <span className="text-xs uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
              {T.metal}
              <FootnoteMark label={T.markLabel}>{T.note}</FootnoteMark>
            </span>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {GRID.metals.map((m, i) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMetal(i)}
                  aria-pressed={metal === i}
                  className="mono rounded-[var(--radius-badge)] px-2.5 py-1 text-sm"
                  style={{
                    border: `2px solid ${metal === i ? 'var(--accent-primary)' : 'var(--surface-border)'}`,
                    background: metal === i ? 'var(--accent-primary)' : 'transparent',
                    color: metal === i ? 'var(--surface)' : 'var(--text-secondary)',
                  }}
                >
                  {m}
                </button>
              ))}
            </div>
            <p className="mt-2 text-xs" style={{ color: 'var(--text-muted)' }}>
              {T.metalNote}
            </p>
          </div>

          <div className="mt-6 flex flex-col gap-5">
            {AXIS_KEYS.map((a, i) => (
              <StepSlider
                key={a}
                axis={a}
                text={T.axis[a]}
                values={GRID.axes[a]}
                index={idx[i]}
                onChange={(v) => setAxis(i, v)}
              />
            ))}
          </div>

          <div className="mt-6">
            <Button variant="secondary" onClick={() => setIdx(defaults)}>
              {T.reset}
            </Button>
          </div>
        </Card>

        <Card accent>
          <h3 className="text-base uppercase tracking-wider">{T.outcome}</h3>
          <div
            className="mt-6 text-5xl md:text-6xl"
            style={{ fontFamily: 'var(--font-display)', color: `var(--status-${ui.tone})` }}
          >
            <span style={{ fontSize: '0.55em', opacity: 0.7 }}>≈</span>
            {pct}%
            <FootnoteMark label={T.markLabel}>{T.note}</FootnoteMark>
          </div>
          <div className="mt-3">
            <Badge tone={ui.tone}>{ui.text}</Badge>
          </div>

          {/* Las tres probabilidades, no solo la ganadora: es lo que de verdad
              dice el modelo, y donde se ve si duda. */}
          <div className="mt-6 flex flex-col gap-3">
            {GRID.classes.map((c, i) => (
              <div key={c}>
                <div className="flex items-baseline justify-between text-xs">
                  <span style={{ color: 'var(--text-secondary)' }}>{T.cls[c]}</span>
                  <span className="mono" style={{ color: `var(--status-${TONE[c]})` }}>
                    ≈{Math.round(probs[i] * 100)}%
                  </span>
                </div>
                <div
                  className="mt-1 h-2.5 w-full overflow-hidden rounded-sm"
                  style={{ background: 'var(--surface-elevated)', border: '1px solid var(--surface-border)' }}
                >
                  <div
                    style={{
                      width: `${probs[i] * 100}%`,
                      height: '100%',
                      background: `var(--status-${TONE[c]})`,
                    }}
                  />
                </div>
              </div>
            ))}
          </div>

          <p className="mt-6 text-sm" style={{ color: 'var(--text-secondary)' }}>
            {T.explain}
          </p>
          <FootnoteText>{T.note}</FootnoteText>
        </Card>
      </div>
    </div>
  )
}
