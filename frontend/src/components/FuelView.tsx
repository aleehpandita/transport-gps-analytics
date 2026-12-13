import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { PageHeader } from './PageHeader'
import { Panel } from './Panel'
import {
  deleteFuelLoad,
  fetchFuelLoads,
  fetchVehicles,
  fuelLoadPhotoUrl,
  saveFuelLoad,
  type FuelLoadInput,
} from '../lib/apiClient'
import { formatMoney } from '../lib/format'
import { cancunDateOf, cancunToday, shiftDate } from '../lib/time'
import type { FuelCheck, FuelLoad, User, Vehicle } from '../types/api'

// Combustible (módulo aparte de la BASE): la bitácora de cargas. Cada ticket de la gasolinera
// se captura aquí (con su foto) y el servidor le pega dónde estaba la unidad a esa hora según
// el GPS. Con las cargas de tanque lleno, más adelante, cada unidad aprende su consumo real.

const input = 'w-full rounded-md border border-line bg-surface-raised px-3 py-2 text-base text-ink sm:text-sm'
const button = 'rounded-md border border-line px-3 py-1.5 text-ink-muted hover:bg-surface-raised disabled:opacity-60'
const primary = 'rounded-md border border-ok/50 bg-ok/15 px-4 py-2 font-medium text-ok hover:bg-ok/25 disabled:opacity-60'

// Qué quiere decir cada revisión, en palabras del cliente
const CHECK_TEXT: Record<FuelCheck, string> = {
  over_capacity: 'Más litros de los que caben en el tanque',
  moving: 'A la hora del ticket la unidad iba en movimiento',
  no_gps: 'Sin posición del GPS cerca de la hora del ticket',
}

// ¿Llenaron el tanque? null = no se sabe (lo normal cuando quien captura no cargó)
const FULL_TANK_OPTIONS: { label: string; value: boolean | null }[] = [
  { label: 'No sé', value: null },
  { label: 'Sí, lleno', value: true },
  { label: 'No', value: false },
]

const litersFmt = new Intl.NumberFormat('es-MX', { maximumFractionDigits: 1 })
const formatLiters = (l: number) => `${litersFmt.format(l)} L`

const clockFmt = new Intl.DateTimeFormat('es-MX', { timeZone: 'America/Cancun', hour: '2-digit', minute: '2-digit', hour12: false })
const dayFmt = new Intl.DateTimeFormat('es-MX', { timeZone: 'America/Cancun', weekday: 'short', day: 'numeric', month: 'short' })

// "2026-12-02T14:05" en hora de Cancún, como lo pide un input datetime-local
function cancunLocalInput(value: Date | string = new Date()): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Cancun',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
      .formatToParts(new Date(value))
      .map((p) => [p.type, p.value]),
  )
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour === '24' ? '00' : parts.hour}:${parts.minute}`
}

export function FuelView({ user, onLogout }: { user: User; onLogout: () => void }) {
  const today = cancunToday()
  const [vehicles, setVehicles] = useState<Vehicle[]>([])
  const [vehicleId, setVehicleId] = useState<number | null>(null)
  const [from, setFrom] = useState(() => shiftDate(today, -30))
  const [to, setTo] = useState(today)
  const [loads, setLoads] = useState<FuelLoad[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [reload, setReload] = useState(0)
  // null: formulario cerrado; 'new': carga nueva; un FuelLoad: editando esa
  const [editing, setEditing] = useState<FuelLoad | 'new' | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    fetchVehicles(controller.signal)
      .then(setVehicles)
      .catch(() => {})
    return () => controller.abort()
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    setError(null)
    fetchFuelLoads({ vehicleId, from, to }, controller.signal)
      .then(setLoads)
      .catch((e) => {
        if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'No se pudieron cargar las cargas.')
      })
    return () => controller.abort()
  }, [vehicleId, from, to, reload])

  const totals = useMemo(() => {
    const list = loads ?? []
    const liters = list.reduce((sum, l) => sum + l.liters, 0)
    const withAmount = list.filter((l) => l.amount !== null)
    const amount = withAmount.reduce((sum, l) => sum + (l.amount ?? 0), 0)
    const litersWithAmount = withAmount.reduce((sum, l) => sum + l.liters, 0)
    return {
      count: list.length,
      liters,
      amount,
      pricePerLiter: litersWithAmount > 0 ? amount / litersWithAmount : null,
      flagged: list.filter((l) => l.checks.length > 0).length,
    }
  }, [loads])

  function saved() {
    setEditing(null)
    setReload((n) => n + 1)
  }

  async function remove(load: FuelLoad) {
    if (!window.confirm(`¿Borrar la carga de ${formatLiters(load.liters)} de ${load.vehicle ?? 'la unidad'}?`)) return
    try {
      await deleteFuelLoad(load.id)
      setReload((n) => n + 1)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo borrar.')
    }
  }

  return (
    <div className="flex min-h-screen flex-col">
      <PageHeader title="Combustible" current="fuel" user={user} onLogout={onLogout} />

      <div className="flex flex-wrap items-end gap-x-4 gap-y-3 border-b border-line bg-surface px-4 py-3 lg:px-6">
        <label className="flex min-w-0 flex-col gap-1 text-xs font-medium text-ink-muted">
          Unidad
          <select
            value={vehicleId ?? ''}
            onChange={(e) => setVehicleId(e.target.value ? Number(e.target.value) : null)}
            className="rounded-md border border-line bg-surface-raised px-3 py-2 text-sm text-ink"
          >
            <option value="">Todas</option>
            {vehicles.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium text-ink-muted">
          Desde
          <input type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} className="rounded-md border border-line bg-surface-raised px-3 py-2 text-sm text-ink" />
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium text-ink-muted">
          Hasta
          <input type="date" value={to} min={from} max={today} onChange={(e) => e.target.value && setTo(e.target.value)} className="rounded-md border border-line bg-surface-raised px-3 py-2 text-sm text-ink" />
        </label>
        {user.can_edit && editing === null && (
          <button type="button" onClick={() => setEditing('new')} className={`${primary} sm:ml-auto`}>
            + Registrar carga
          </button>
        )}
      </div>

      <main className="flex flex-col gap-4 p-4 lg:p-6">
        {editing !== null && (
          <Panel index={1} title={editing === 'new' ? 'Nueva carga' : 'Editar carga'}>
            <FuelLoadForm
              vehicles={vehicles}
              initial={editing === 'new' ? null : editing}
              defaultVehicleId={vehicleId ?? (vehicles.length === 1 ? vehicles[0].id : null)}
              onSaved={saved}
              onCancel={() => setEditing(null)}
            />
          </Panel>
        )}

        <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Cargas" value={String(totals.count)} />
          <Stat label="Litros" value={formatLiters(totals.liters)} />
          <Stat label="Gasto" value={formatMoney(totals.amount)} />
          <Stat label="Precio promedio" value={totals.pricePerLiter !== null ? `${formatMoney(totals.pricePerLiter)}/L` : '—'} />
        </section>

        {totals.flagged > 0 && (
          <p className="rounded-md border border-risk/50 bg-risk/10 px-4 py-2 text-sm text-risk">
            {totals.flagged === 1 ? '1 carga no cuadra' : `${totals.flagged} cargas no cuadran`} con el GPS o con el tanque. Revísalas abajo.
          </p>
        )}

        <Panel index={editing !== null ? 2 : 1} title="Cargas" aside={loads ? `${loads.length}` : undefined}>
          {error && <p className="p-4 text-late">{error}</p>}
          {!loads && !error && <p className="p-4 text-sm text-ink-muted">Cargando…</p>}
          {loads && loads.length === 0 && (
            <p className="p-4 text-sm text-ink-muted">
              No hay cargas en estas fechas.{user.can_edit && ' Registra la primera con el botón de arriba.'}
            </p>
          )}
          {loads && loads.length > 0 && (
            <ul className="divide-y divide-line">
              {loads.map((load) => (
                <FuelLoadRow
                  key={load.id}
                  load={load}
                  canEdit={user.can_edit}
                  onEdit={() => {
                    setEditing(load)
                    window.scrollTo({ top: 0, behavior: 'smooth' })
                  }}
                  onDelete={() => remove(load)}
                />
              ))}
            </ul>
          )}
        </Panel>

        <p className="text-xs text-ink-muted">
          El consumo de cada unidad se calcula sumando sus cargas a lo largo del tiempo: entre más cargas registradas, más
          preciso. No hace falta llenar el tanque; si alguna vez lo llenan, márcalo y el cálculo se afina.
        </p>
      </main>
    </div>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-line bg-surface px-4 py-3">
      <div className="text-xs text-ink-muted">{label}</div>
      <div className="mt-1 text-lg font-semibold tabular-nums">{value}</div>
    </div>
  )
}

function FuelLoadRow({ load, canEdit, onEdit, onDelete }: { load: FuelLoad; canEdit: boolean; onEdit: () => void; onDelete: () => void }) {
  const day = cancunDateOf(load.loaded_at)

  return (
    <li className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-start sm:gap-4">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="font-semibold tabular-nums">{formatLiters(load.liters)}</span>
          {load.amount !== null && <span className="tabular-nums">{formatMoney(load.amount)}</span>}
          {load.price_per_liter !== null && (
            <span className="text-sm text-ink-muted tabular-nums">{formatMoney(load.price_per_liter)}/L</span>
          )}
          {load.full_tank !== null && (
            <span
              className={`rounded px-1.5 py-0.5 text-xs ${load.full_tank ? 'bg-ok/15 text-ok' : 'bg-surface-raised text-ink-muted'}`}
            >
              {load.full_tank ? 'Tanque lleno' : 'Carga parcial'}
            </span>
          )}
        </div>

        <div className="mt-1 text-sm text-ink-muted">
          <span className="text-ink">{load.vehicle}</span> · {dayFmt.format(new Date(load.loaded_at))},{' '}
          {clockFmt.format(new Date(load.loaded_at))}
          {load.station && ` · ${load.station}`}
          {load.odometer_km !== null && ` · ${load.odometer_km.toLocaleString('es-MX')} km`}
        </div>

        {load.gps && (
          <div className="mt-1 text-sm text-ink-muted">
            GPS a las {clockFmt.format(new Date(load.gps.time))}:{' '}
            {load.gps.speed > 5 ? `en movimiento a ${Math.round(load.gps.speed)} km/h` : 'detenida'} ·{' '}
            <a href={`#/historial/${load.vehicle_id}/${day}`} className="text-ok underline hover:no-underline">
              ver en el historial
            </a>
          </div>
        )}

        {load.checks.length > 0 && (
          <ul className="mt-2 flex flex-col gap-1">
            {load.checks.map((check) => (
              <li key={check} className="flex items-center gap-2 text-sm text-risk">
                <span aria-hidden="true">⚠</span>
                {CHECK_TEXT[check]}
              </li>
            ))}
          </ul>
        )}

        {load.notes && <p className="mt-1 text-sm text-ink-muted italic">{load.notes}</p>}
      </div>

      <div className="flex shrink-0 flex-wrap gap-2">
        {load.has_photo && (
          <a href={fuelLoadPhotoUrl(load.id)} target="_blank" rel="noreferrer" className={button}>
            Ver ticket
          </a>
        )}
        {canEdit && (
          <>
            <button type="button" onClick={onEdit} className={button}>
              Editar
            </button>
            <button type="button" onClick={onDelete} className={button}>
              Borrar
            </button>
          </>
        )}
      </div>
    </li>
  )
}

interface FuelLoadFormProps {
  vehicles: Vehicle[]
  initial: FuelLoad | null
  defaultVehicleId: number | null
  onSaved: () => void
  onCancel: () => void
}

function FuelLoadForm({ vehicles, initial, defaultVehicleId, onSaved, onCancel }: FuelLoadFormProps) {
  const [vehicleId, setVehicleId] = useState<string>(String(initial?.vehicle_id ?? defaultVehicleId ?? ''))
  const [loadedAt, setLoadedAt] = useState(() => cancunLocalInput(initial?.loaded_at ?? new Date()))
  const [liters, setLiters] = useState(initial ? String(initial.liters) : '')
  const [amount, setAmount] = useState(initial?.amount != null ? String(initial.amount) : '')
  // null = no se sabe. Por defecto no se sabe: casi nadie llena el tanque en cada carga
  const [fullTank, setFullTank] = useState<boolean | null>(initial ? initial.full_tank : null)
  const [station, setStation] = useState(initial?.station ?? '')
  const [odometer, setOdometer] = useState(initial?.odometer_km != null ? String(initial.odometer_km) : '')
  const [notes, setNotes] = useState(initial?.notes ?? '')
  const [photo, setPhoto] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)

    const data: FuelLoadInput = {
      vehicle_id: Number(vehicleId),
      loaded_at: loadedAt,
      liters: Number(liters),
      amount: amount.trim() ? Number(amount) : null,
      full_tank: fullTank,
      odometer_km: odometer.trim() ? Number(odometer) : null,
      station: station.trim() || null,
      notes: notes.trim() || null,
      photo,
    }

    try {
      await saveFuelLoad(data, initial?.id)
      onSaved()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar.')
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4 p-4 text-sm">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <label className="flex flex-col gap-1">
          <span className="text-ink-muted">Unidad</span>
          <select required value={vehicleId} onChange={(e) => setVehicleId(e.target.value)} className={input}>
            <option value="" disabled>
              Elige la unidad
            </option>
            {vehicles.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-ink-muted">Fecha y hora del ticket</span>
          <input
            required
            type="datetime-local"
            value={loadedAt}
            max={cancunLocalInput()}
            onChange={(e) => setLoadedAt(e.target.value)}
            className={input}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-ink-muted">Litros</span>
          <input
            required
            type="number"
            inputMode="decimal"
            min={1}
            max={2000}
            step="0.01"
            value={liters}
            onChange={(e) => setLiters(e.target.value)}
            placeholder="52.40"
            className={input}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-ink-muted">Monto (pesos)</span>
          <input
            type="number"
            inputMode="decimal"
            min={0}
            step="0.01"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="1,310.00"
            className={input}
          />
        </label>
      </div>

      <fieldset className="flex flex-col gap-2 rounded-md border border-line bg-surface-raised px-3 py-3">
        <legend className="px-1 font-medium">¿Llenaron el tanque?</legend>
        <div className="flex flex-wrap gap-2" role="radiogroup">
          {FULL_TANK_OPTIONS.map((option) => (
            <button
              key={option.label}
              type="button"
              role="radio"
              aria-checked={fullTank === option.value}
              onClick={() => setFullTank(option.value)}
              className={`rounded-md border px-4 py-2 ${
                fullTank === option.value ? 'border-ok bg-ok/15 font-medium text-ok' : 'border-line text-ink-muted hover:bg-surface'
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>
        <span className="text-ink-muted">Si no sabes, déjalo en "No sé". Sirve igual: el consumo se calcula sumando las cargas.</span>
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <label className="flex flex-col gap-1">
          <span className="text-ink-muted">Gasolinera (opcional)</span>
          <input maxLength={120} value={station} onChange={(e) => setStation(e.target.value)} placeholder="Pemex Av. Kabah" className={input} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-ink-muted">Odómetro en km (opcional)</span>
          <input
            type="number"
            inputMode="numeric"
            min={0}
            step={1}
            value={odometer}
            onChange={(e) => setOdometer(e.target.value)}
            placeholder="84500"
            className={input}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-ink-muted">{initial?.has_photo ? 'Cambiar foto del ticket' : 'Foto del ticket'}</span>
          {/* En el celular abre la cámara o la galería */}
          <input
            type="file"
            accept="image/*"
            onChange={(e) => setPhoto(e.target.files?.[0] ?? null)}
            className="text-sm file:mr-3 file:rounded-md file:border file:border-line file:bg-surface-raised file:px-3 file:py-2 file:text-ink"
          />
        </label>
      </div>

      <label className="flex flex-col gap-1">
        <span className="text-ink-muted">Notas (opcional)</span>
        <textarea maxLength={1000} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} className={input} />
      </label>

      {error && <p className="text-late">{error}</p>}

      <div className="flex gap-2">
        <button type="submit" disabled={busy} className={primary}>
          {busy ? 'Guardando…' : 'Guardar carga'}
        </button>
        <button type="button" disabled={busy} onClick={onCancel} className={button}>
          Cancelar
        </button>
      </div>
    </form>
  )
}
