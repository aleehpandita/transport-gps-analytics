import { useEffect, useState } from 'react'
import { PageHeader } from './PageHeader'
import { Panel } from './Panel'
import { UserManager, type UserActions } from './UserManager'
import { VehicleEditRow } from './VehicleEditRow'
import {
  createMyPortalLink,
  createCompanyUser,
  deleteCompanyUser,
  fetchCompanyUsers,
  fetchCompanyVehicles,
  fetchMyBilling,
  resetCompanyUserPassword,
  updateCompanyUser,
  updateCompanyVehicle,
  type VehicleEditInput,
} from '../lib/apiClient'
import { formatDate, formatLastSeen, formatMoney } from '../lib/format'
import { VEHICLE_SIGNAL } from '../lib/vehicleIcon'
import type { AccountUser, AdminVehicle, MyBilling, User } from '../types/api'

// Mi empresa: el dueño arregla sus unidades (nombre, placas, ícono y color en el mapa) y da
// de alta a su gente: operadores que confirman servicios y usuarios de solo consulta. Abajo,
// su suscripción: cuánto paga, sus recibos y el portal de Stripe para cambiar su tarjeta.

const actions: UserActions = {
  create: createCompanyUser,
  update: updateCompanyUser,
  resetPassword: resetCompanyUserPassword,
  remove: deleteCompanyUser,
}

export function CompanyUsersView({ user, onLogout }: { user: User; onLogout: () => void }) {
  const [users, setUsers] = useState<AccountUser[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    fetchCompanyUsers(controller.signal)
      .then(setUsers)
      .catch((e) => {
        if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'No se pudo cargar.')
      })
    return () => controller.abort()
  }, [reload])

  return (
    <div className="flex min-h-screen flex-col">
      <PageHeader title="Mi empresa" current="users" user={user} onLogout={onLogout} />
      <main className="flex flex-col gap-4 p-4 lg:p-6">
        <CompanyVehicles />

        <Panel index={2} title="Usuarios" aside={users ? `${users.length}` : undefined}>
          <div className="p-4">
            {error && <p className="text-late">{error}</p>}
            {users && (
              <UserManager users={users} actions={actions} currentUserId={user.id} onChanged={() => setReload((n) => n + 1)} />
            )}
          </div>
        </Panel>

        <MySubscription />
      </main>
    </div>
  )
}

function CompanyVehicles() {
  const [vehicles, setVehicles] = useState<AdminVehicle[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    fetchCompanyVehicles(controller.signal)
      .then(setVehicles)
      .catch((e) => {
        if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'No se pudo cargar.')
      })
    return () => controller.abort()
  }, [reload])

  async function save(id: number, input: VehicleEditInput) {
    setBusy(true)
    setError(null)
    try {
      await updateCompanyVehicle(id, input)
      setReload((n) => n + 1)
      return true
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo guardar.')
      return false
    } finally {
      setBusy(false)
    }
  }

  return (
    <Panel index={1} title="Unidades" aside={vehicles ? `${vehicles.length}` : undefined}>
      <div className="flex flex-col gap-3 p-4 text-sm">
        {error && (
          <p role="alert" className="rounded-md border border-late/40 bg-late/10 px-3 py-2 text-late">
            {error}
          </p>
        )}
        <p className="text-ink-muted">Con "Editar" cambias el nombre, las placas y cómo se ve cada unidad en el mapa.</p>

        <div className="-mx-4 overflow-x-auto px-4">
          <table className="w-full min-w-[480px] text-left">
            <thead className="text-ink-muted">
              <tr>
                <th className="px-3 py-2 font-normal">Unidad</th>
                <th className="px-3 py-2 font-normal">Placas</th>
                <th className="px-3 py-2 font-normal">Último reporte</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {vehicles?.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-3 py-3 text-ink-muted">
                    Todavía no hay unidades. EkMira las da de alta al instalar el equipo.
                  </td>
                </tr>
              )}
              {vehicles?.map((v) => (
                <VehicleEditRow key={v.id} vehicle={v} busy={busy} columns={4} onSave={(input) => save(v.id, input)}>
                  <td className="px-3 py-2 text-ink-muted">{v.plate ?? '—'}</td>
                  <td className="px-3 py-2">
                    <span className={VEHICLE_SIGNAL[v.signal].className}>{VEHICLE_SIGNAL[v.signal].label}</span>
                    {v.last_report_at && <span className="ml-2 text-ink-muted">{formatLastSeen(v.last_report_at)}</span>}
                  </td>
                </VehicleEditRow>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </Panel>
  )
}

const STATUS_LABEL: Record<MyBilling['billing_status'], string> = {
  none: '',
  pending: 'Esperando tu primer pago',
  active: 'Al corriente',
  past_due: 'No se pudo cobrar tu tarjeta. Actualízala para no perder el servicio.',
  unpaid: 'Pago pendiente',
  canceled: 'Cancelada',
}

// Mi suscripción: solo aparece si la empresa ya tiene cobro con Stripe
function MySubscription() {
  const [billing, setBilling] = useState<MyBilling | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    fetchMyBilling(controller.signal)
      .then(setBilling)
      .catch(() => undefined)
    return () => controller.abort()
  }, [])

  if (!billing || billing.billing_status === 'none') return null

  async function openPortal() {
    setBusy(true)
    setError(null)
    try {
      window.location.assign(await createMyPortalLink())
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo abrir.')
      setBusy(false)
    }
  }

  const warn = billing.billing_status === 'past_due' || billing.billing_status === 'unpaid'

  return (
    <Panel index={3} title="Mi suscripción" aside={billing.plan_label ?? undefined}>
      <div className="flex flex-col gap-3 p-4 text-sm">
        <p className={warn ? 'text-late' : 'text-ink-muted'}>{STATUS_LABEL[billing.billing_status]}</p>
        <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-3">
          {billing.billed_units !== null && (
            <div>
              <dt className="text-xs text-ink-muted">Unidades</dt>
              <dd className="tabular-nums">{billing.billed_units}</dd>
            </div>
          )}
          {billing.monthly_total !== null && (
            <div>
              <dt className="text-xs text-ink-muted">Al mes (con IVA)</dt>
              <dd className="tabular-nums">{formatMoney(billing.monthly_total)}</dd>
            </div>
          )}
          {billing.current_period_end && (
            <div>
              <dt className="text-xs text-ink-muted">{billing.cancel_at_period_end ? 'Termina el' : 'Siguiente cobro'}</dt>
              <dd>{formatDate(billing.current_period_end)}</dd>
            </div>
          )}
        </dl>

        {billing.can_manage && (
          <button type="button" onClick={openPortal} disabled={busy} className="self-start rounded-md border border-ok/50 bg-ok/15 px-3 py-1.5 font-medium text-ok hover:bg-ok/25 disabled:opacity-60">
            {busy ? 'Abriendo…' : 'Cambiar tarjeta y ver recibos'}
          </button>
        )}
        {error && <p className="text-late">{error}</p>}

        {billing.payments.length > 0 && (
          <ul className="divide-y divide-line rounded-md border border-line">
            {billing.payments.map((p) => (
              <li key={p.id} className="flex flex-wrap items-baseline gap-3 px-3 py-2">
                <span>{p.occurred_at ? formatDate(p.occurred_at) : '—'}</span>
                <span className="text-ink-muted">{p.description ?? 'Pago'}</span>
                <span className="ml-auto tabular-nums">{formatMoney(p.amount)}</span>
                {p.invoice_url && (
                  <a href={p.invoice_url} target="_blank" rel="noreferrer" className="text-accent hover:underline">
                    Recibo
                  </a>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Panel>
  )
}
