import { useEffect, useState, type FormEvent } from 'react'
import { PageHeader } from './PageHeader'
import { Panel } from './Panel'
import {
  changeBilledUnits,
  createAdminPortalLink,
  createCheckoutLink,
  fetchBillingOverview,
  fetchCompanyBilling,
  setCancelAtPeriodEnd,
} from '../lib/apiClient'
import { formatDate, formatMoney } from '../lib/format'
import type { BillingDetail, BillingOverview, BillingPlan, BillingPlanKey, BillingRow, BillingStatus, User } from '../types/api'

// Cobros: la suscripción de cada cliente con Stripe. A la izquierda todas las empresas con su
// estado de cobro; al elegir una, su plan, el link de alta para mandarle, las acciones
// (cambiar unidades, cancelar, portal) y su historial de pagos.

const input = 'rounded-md border border-line bg-surface-raised px-3 py-1.5'
const button = 'rounded-md border border-line px-2.5 py-1 text-ink-muted hover:bg-surface-raised disabled:opacity-60'
const primary = 'rounded-md border border-ok/50 bg-ok/15 px-3 py-1.5 font-medium text-ok hover:bg-ok/25 disabled:opacity-60'

const STATUS: Record<BillingStatus, { label: string; className: string }> = {
  none: { label: 'Sin suscripción', className: 'text-ink-muted' },
  pending: { label: 'Esperando primer pago', className: 'text-risk' },
  active: { label: 'Al corriente', className: 'text-ok' },
  past_due: { label: 'Cobro fallido', className: 'text-late' },
  unpaid: { label: 'Sin pagar', className: 'text-late' },
  canceled: { label: 'Cancelada', className: 'text-ink-muted' },
}

const errorText = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback)

export function BillingView({ user, onLogout }: { user: User; onLogout: () => void }) {
  const [overview, setOverview] = useState<BillingOverview | null>(null)
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    fetchBillingOverview(controller.signal)
      .then((result) => {
        setOverview(result)
        setSelectedId((current) => current ?? result.data[0]?.id ?? null)
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(errorText(e, 'No se pudo cargar.'))
      })
    return () => controller.abort()
  }, [reload])

  const summary = overview?.summary

  return (
    <div className="flex min-h-screen flex-col">
      <PageHeader title="Cobros" current="billing" user={user} onLogout={onLogout} />

      <main className="grid flex-1 gap-4 p-4 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)] lg:p-6">
        <div className="flex flex-col gap-4">
          {summary && !summary.stripe_configured && (
            <p className="rounded-md border border-risk/50 bg-risk/10 px-4 py-3 text-sm text-risk">
              Stripe todavía no está conectado. Falta poner STRIPE_SECRET y STRIPE_WEBHOOK_SECRET en el .env del servidor
              (ver docs/cobros-stripe.md).
            </p>
          )}

          {summary && (
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <Stat label="Al mes (con IVA)" value={formatMoney(summary.monthly_total)} />
              <Stat label="Cobrado este mes" value={formatMoney(summary.collected_this_month)} />
              <Stat label="Suscripciones activas" value={String(summary.active)} />
              <Stat
                label="Con cobro fallido"
                value={String(summary.past_due)}
                tone={summary.past_due > 0 ? 'text-late' : undefined}
              />
            </dl>
          )}

          <Panel index={1} title="Empresas" aside={overview ? `${overview.data.length}` : undefined}>
            <div className="flex flex-col gap-3 p-4 text-sm">
              {error && <p className="text-late">{error}</p>}
              <ul className="divide-y divide-line rounded-md border border-line">
                {overview?.data.map((c) => (
                  <li key={c.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedId(c.id)}
                      aria-current={c.id === selectedId}
                      className={`flex w-full flex-wrap items-baseline gap-x-3 gap-y-1 px-3 py-2 text-left hover:bg-surface-raised ${c.id === selectedId ? 'bg-surface-raised' : ''}`}
                    >
                      <span className="font-medium">{c.name}</span>
                      {c.status === 'suspended' && <span className="text-xs text-late">Suspendida</span>}
                      <span className="ml-auto tabular-nums text-ink-muted">
                        {c.monthly_total !== null && c.billing_status !== 'none' ? `${formatMoney(c.monthly_total)}/mes` : ''}
                      </span>
                      <span className={`w-full text-xs ${STATUS[c.billing_status].className}`}>
                        {STATUS[c.billing_status].label}
                        {c.cancel_at_period_end && ' · se cancela al terminar el periodo'}
                      </span>
                    </button>
                  </li>
                ))}
                {overview?.data.length === 0 && <li className="px-3 py-2 text-ink-muted">Todavía no hay empresas.</li>}
              </ul>
            </div>
          </Panel>
        </div>

        {selectedId !== null && overview && (
          <CompanyBilling
            key={selectedId}
            companyId={selectedId}
            plans={overview.plans}
            iva={overview.iva}
            onChanged={() => setReload((n) => n + 1)}
          />
        )}
      </main>
    </div>
  )
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="rounded-lg border border-line bg-surface px-4 py-3">
      <dt className="text-xs text-ink-muted">{label}</dt>
      <dd className={`mt-1 text-lg font-semibold tabular-nums ${tone ?? ''}`}>{value}</dd>
    </div>
  )
}

function CompanyBilling({
  companyId,
  plans,
  iva,
  onChanged,
}: {
  companyId: number
  plans: BillingPlan[]
  iva: number
  onChanged: () => void
}) {
  const [company, setCompany] = useState<BillingDetail | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    fetchCompanyBilling(companyId, controller.signal)
      .then(setCompany)
      .catch((e) => {
        if (!controller.signal.aborted) setError(errorText(e, 'No se pudo cargar.'))
      })
    return () => controller.abort()
  }, [companyId, reload])

  if (error) return <p className="p-4 text-sm text-late">{error}</p>
  if (!company) return <p className="p-4 text-sm text-ink-muted">Cargando…</p>

  const changed = () => {
    setReload((n) => n + 1)
    onChanged()
  }

  const status = STATUS[company.billing_status]
  // Se puede generar un link nuevo si no tiene suscripción viva (nunca tuvo, no pagó o la canceló)
  const canSignUp = !company.has_subscription

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Panel index={2} title={company.name} aside={<span className={status.className}>{status.label}</span>}>
        <div className="flex flex-col gap-4 p-4 text-sm">
          {company.status === 'suspended' && (
            <p className="rounded-md border border-late/50 bg-late/10 px-3 py-2 text-late">
              {company.auto_suspended
                ? 'Suspendida automáticamente por falta de pago. Se reactiva sola en cuanto pague.'
                : 'Suspendida a mano desde Clientes. Un pago no la reactiva.'}
            </p>
          )}

          {company.billing_status !== 'none' && (
            <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
              <Field label="Plan" value={company.plan_label ?? '—'} />
              <Field
                label="Unidades que se cobran"
                value={`${company.billed_units ?? '—'}${company.vehicles_count !== null ? ` (tiene ${company.vehicles_count} en el panel)` : ''}`}
              />
              <Field
                label="Mensualidad por unidad"
                value={company.unit_price !== null ? `${formatMoney(company.unit_price)} + IVA` : '—'}
              />
              <Field
                label="Total al mes (con IVA)"
                value={company.monthly_total !== null ? formatMoney(company.monthly_total) : '—'}
              />
              {company.current_period_end && (
                <Field
                  label={company.cancel_at_period_end ? 'Termina el' : 'Siguiente cobro'}
                  value={formatDate(company.current_period_end)}
                />
              )}
              {company.billing_started_at && <Field label="Cliente desde" value={formatDate(company.billing_started_at)} />}
            </dl>
          )}

          {company.checkout_url && <CheckoutLink company={company} />}

          {company.has_subscription && <SubscriptionActions company={company} onChanged={changed} />}

          {canSignUp && (
            <SignupForm
              company={company}
              plans={plans}
              iva={iva}
              hasLink={company.checkout_url !== null}
              onCreated={changed}
            />
          )}
        </div>
      </Panel>

      <Panel index={3} title="Pagos" aside={`${company.payments.length}`}>
        <div className="overflow-x-auto p-4 text-sm">
          {company.payments.length === 0 ? (
            <p className="text-ink-muted">Todavía no hay cobros.</p>
          ) : (
            <table className="w-full text-left">
              <thead className="text-xs text-ink-muted">
                <tr>
                  <th className="py-1 pr-4 font-normal">Fecha</th>
                  <th className="py-1 pr-4 font-normal">Concepto</th>
                  <th className="py-1 pr-4 text-right font-normal">Monto</th>
                  <th className="py-1 pr-4 font-normal">Estado</th>
                  <th className="py-1 font-normal" />
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {company.payments.map((p) => (
                  <tr key={p.id}>
                    <td className="py-2 pr-4 whitespace-nowrap">{p.occurred_at ? formatDate(p.occurred_at) : '—'}</td>
                    <td className="py-2 pr-4">{p.description ?? 'Cobro'}</td>
                    <td className="py-2 pr-4 text-right tabular-nums">{formatMoney(p.amount)}</td>
                    <td className="py-2 pr-4">
                      {p.status === 'paid' ? (
                        <span className="text-ok">Pagado</span>
                      ) : (
                        <span className="text-late" title={p.failure_message ?? undefined}>
                          Falló{p.failure_message ? `: ${p.failure_message}` : ''}
                        </span>
                      )}
                    </td>
                    <td className="py-2 text-right">
                      {p.invoice_url && (
                        <a href={p.invoice_url} target="_blank" rel="noreferrer" className="text-accent hover:underline">
                          Recibo
                        </a>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </Panel>
    </div>
  )
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-ink-muted">{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  )
}

// El link vigente para mandarle al cliente por WhatsApp o correo
function CheckoutLink({ company }: { company: BillingRow }) {
  const [copied, setCopied] = useState(false)

  async function copy() {
    if (!company.checkout_url) return
    try {
      await navigator.clipboard.writeText(company.checkout_url)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      // Sin permiso del portapapeles: el link se puede seleccionar a mano
    }
  }

  return (
    <div className="flex flex-col gap-2 rounded-md border border-accent/40 bg-accent/5 p-3">
      <p className="font-medium">Link de pago para el cliente</p>
      <p className="text-ink-muted">
        Al abrirlo registra su tarjeta y paga{' '}
        {company.initial_total !== null ? <strong className="text-ink">{formatMoney(company.initial_total)}</strong> : 'el pago inicial'}{' '}
        (instalación + primer mes). Después Stripe le cobra {company.monthly_total !== null ? formatMoney(company.monthly_total) : 'la mensualidad'} cada
        mes, solo.
        {company.checkout_expires_at && ` Vence el ${formatDate(company.checkout_expires_at)}.`}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <input readOnly value={company.checkout_url ?? ''} onFocus={(e) => e.currentTarget.select()} className={`${input} min-w-0 flex-1 font-mono text-xs`} />
        <button type="button" onClick={copy} className={primary}>
          {copied ? 'Copiado' : 'Copiar'}
        </button>
      </div>
    </div>
  )
}

// Alta: genera el link de pago con el plan, las unidades y los precios de la cotización
function SignupForm({
  company,
  plans,
  iva,
  hasLink,
  onCreated,
}: {
  company: BillingRow
  plans: BillingPlan[]
  iva: number
  hasLink: boolean
  onCreated: () => void
}) {
  const initialPlan = plans.find((p) => p.key === (company.billing_plan ?? 'normal')) ?? plans[0]
  const [open, setOpen] = useState(!hasLink)
  const [plan, setPlan] = useState<BillingPlanKey>(initialPlan.key)
  const [units, setUnits] = useState(String(company.billed_units ?? company.vehicles_count ?? 1))
  const [unitPrice, setUnitPrice] = useState(String(company.unit_price ?? initialPlan.unit_price))
  const [installation, setInstallation] = useState(String(company.installation_price ?? initialPlan.installation_price))
  const [chargeInstallation, setChargeInstallation] = useState(true)
  const [email, setEmail] = useState(company.contact_email ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  function choosePlan(key: BillingPlanKey) {
    const chosen = plans.find((p) => p.key === key)
    setPlan(key)
    if (chosen) {
      setUnitPrice(String(chosen.unit_price))
      setInstallation(String(chosen.installation_price))
    }
  }

  const n = Number(units) || 0
  const withIva = (amount: number) => Math.round(amount * (1 + iva) * 100) / 100
  const monthly = n * withIva(Number(unitPrice) || 0)
  const initial = monthly + (chargeInstallation ? n * withIva(Number(installation) || 0) : 0)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await createCheckoutLink(company.id, {
        plan,
        units: n,
        unit_price: Number(unitPrice),
        installation_price: chargeInstallation ? Number(installation) : 0,
        email: email.trim(),
      })
      setOpen(false)
      onCreated()
    } catch (err) {
      setError(errorText(err, 'No se pudo generar el link.'))
    } finally {
      setBusy(false)
    }
  }

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className={`${button} self-start`}>
        {hasLink ? 'Generar otro link (cancela el anterior)' : 'Dar de alta el cobro'}
      </button>
    )
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3 rounded-md border border-line p-3">
      <p className="font-medium">Dar de alta el cobro</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1">
          <span className="text-xs text-ink-muted">Plan</span>
          <select value={plan} onChange={(e) => choosePlan(e.target.value as BillingPlanKey)} className={input}>
            {plans.map((p) => (
              <option key={p.key} value={p.key}>
                {p.label} ({formatMoney(p.unit_price)} + IVA)
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-ink-muted">Unidades</span>
          <input type="number" min={1} max={500} required value={units} onChange={(e) => setUnits(e.target.value)} className={input} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-ink-muted">Mensualidad por unidad (sin IVA)</span>
          <input type="number" min={1} step="0.01" required value={unitPrice} onChange={(e) => setUnitPrice(e.target.value)} className={input} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-ink-muted">Instalación por unidad (sin IVA)</span>
          <input
            type="number"
            min={0}
            step="0.01"
            required
            disabled={!chargeInstallation}
            value={installation}
            onChange={(e) => setInstallation(e.target.value)}
            className={input}
          />
        </label>
        <label className="flex items-center gap-2 sm:col-span-2">
          <input type="checkbox" checked={chargeInstallation} onChange={(e) => setChargeInstallation(e.target.checked)} />
          <span>Cobrar la instalación en el pago inicial</span>
        </label>
        <label className="flex flex-col gap-1 sm:col-span-2">
          <span className="text-xs text-ink-muted">Correo del cliente (ahí le llegan los recibos de Stripe)</span>
          <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className={input} />
        </label>
      </div>

      <p className="text-ink-muted">
        Pago inicial: <strong className="text-ink tabular-nums">{formatMoney(initial)}</strong> · Después:{' '}
        <strong className="text-ink tabular-nums">{formatMoney(monthly)}</strong> al mes, con IVA.
      </p>

      {error && <p className="text-late">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={busy || n < 1} className={primary}>
          {busy ? 'Generando…' : 'Generar link de pago'}
        </button>
        {hasLink && (
          <button type="button" onClick={() => setOpen(false)} className={button}>
            Cancelar
          </button>
        )}
      </div>
    </form>
  )
}

// Con suscripción viva: portal del cliente, cambiar unidades y cancelar
function SubscriptionActions({ company, onChanged }: { company: BillingRow; onChanged: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [portalUrl, setPortalUrl] = useState<string | null>(null)
  const [editingUnits, setEditingUnits] = useState(false)
  const [units, setUnits] = useState(String(company.billed_units ?? 1))

  async function run(action: () => Promise<unknown>) {
    setBusy(true)
    setError(null)
    try {
      await action()
      return true
    } catch (e) {
      setError(errorText(e, 'No se pudo hacer el cambio.'))
      return false
    } finally {
      setBusy(false)
    }
  }

  async function saveUnits(e: FormEvent) {
    e.preventDefault()
    if (await run(() => changeBilledUnits(company.id, Number(units)))) {
      setEditingUnits(false)
      onChanged()
    }
  }

  async function toggleCancel() {
    const cancel = !company.cancel_at_period_end
    const ok =
      !cancel ||
      window.confirm(
        `¿Cancelar la suscripción de ${company.name}? Sigue activa hasta el ${company.current_period_end ? formatDate(company.current_period_end) : 'final del periodo pagado'} y después se suspende sola.`,
      )
    if (ok && (await run(() => setCancelAtPeriodEnd(company.id, cancel)))) onChanged()
  }

  return (
    <div className="flex flex-col gap-3 border-t border-line pt-3">
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={() => run(() => createAdminPortalLink(company.id).then(setPortalUrl))} className={button}>
          Link para cambiar tarjeta
        </button>
        {!editingUnits && (
          <button type="button" disabled={busy} onClick={() => setEditingUnits(true)} className={button}>
            Cambiar unidades
          </button>
        )}
        <button type="button" disabled={busy} onClick={toggleCancel} className={button}>
          {company.cancel_at_period_end ? 'No cancelar' : 'Cancelar al terminar el periodo'}
        </button>
      </div>

      {portalUrl && (
        <p className="text-ink-muted">
          Mándale este link al cliente para que cambie su tarjeta o descargue sus recibos (sirve por unos minutos):{' '}
          <a href={portalUrl} target="_blank" rel="noreferrer" className="break-all text-accent hover:underline">
            {portalUrl}
          </a>
        </p>
      )}

      {editingUnits && (
        <form onSubmit={saveUnits} className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1">
            <span className="text-xs text-ink-muted">Unidades que se cobran desde el siguiente mes</span>
            <input type="number" min={1} max={500} required value={units} onChange={(e) => setUnits(e.target.value)} className={`${input} w-32`} />
          </label>
          <button type="submit" disabled={busy} className={primary}>
            Guardar
          </button>
          <button type="button" onClick={() => setEditingUnits(false)} className={button}>
            Cancelar
          </button>
        </form>
      )}

      {error && <p className="text-late">{error}</p>}
    </div>
  )
}
