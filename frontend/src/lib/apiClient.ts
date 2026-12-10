import type {
  AlertRule,
  AlertRuleInput,
  AlertRow,
  AlertsPage,
  AlertType,
  Geofence,
  GeofenceInput,
  AdminCompany,
  AdminCompanyDetail,
  AdminVehicle,
  AccountUser,
  BillingDetail,
  BillingOverview,
  BillingPlanKey,
  BillingRow,
  MyBilling,
  CompanyRole,
  Collection,
  DailyReportRow,
  AlertsReport,
  DistanceReport,
  GeofenceVisitsReport,
  ReportSheets,
  EventsPage,
  FuelLoad,
  FuelType,
  OperationDay,
  ReviewStatus,
  TripReview,
  VehicleEventType,
  StopsReport,
  TripsReport,
  LivePosition,
  MapZone,
  Paginated,
  RouteDay,
  ScheduledService,
  Trip,
  User,
  Vehicle,
  VehicleIcon,
} from '../types/api'

export class ApiError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

// Se dispara cuando la API responde 401 o 419: la sesión ya no existe o expiró.
// App.tsx lo escucha y regresa a la pantalla de login.
export const AUTH_EXPIRED_EVENT = 'auth:expired'

function notifyIfSessionExpired(status: number): void {
  if (status === 401 || status === 419) {
    window.dispatchEvent(new Event(AUTH_EXPIRED_EVENT))
  }
}

// El panel y la API van en el mismo dominio (proxy de Vite en desarrollo, Nginx en
// producción), así que la cookie de sesión viaja sola con credentials: 'same-origin'.
export async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(`/api${path}`, {
    headers: { Accept: 'application/json' },
    credentials: 'same-origin',
    signal,
  })

  if (!res.ok) {
    notifyIfSessionExpired(res.status)
    throw new ApiError(res.status, `GET /api${path} respondió ${res.status}`)
  }

  return res.json() as Promise<T>
}

// Sanctum protege los POST con CSRF: primero entrega la cookie XSRF-TOKEN y el panel la
// regresa en el encabezado X-XSRF-TOKEN. La cookie no es HttpOnly justo para poder leerla.
function readCookie(name: string): string | null {
  const match = document.cookie.split('; ').find((row) => row.startsWith(`${name}=`))
  return match ? decodeURIComponent(match.slice(name.length + 1)) : null
}

async function ensureCsrfCookie(): Promise<void> {
  await fetch('/sanctum/csrf-cookie', { credentials: 'same-origin' })
}

async function postJson<T>(path: string, body: unknown = {}): Promise<T> {
  return sendJson<T>('POST', path, body)
}

async function sendJson<T>(method: 'POST' | 'PATCH' | 'DELETE', path: string, body: unknown = {}): Promise<T> {
  await ensureCsrfCookie()

  const res = await fetch(`/api${path}`, {
    method,
    credentials: 'same-origin',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-XSRF-TOKEN': readCookie('XSRF-TOKEN') ?? '',
    },
    body: JSON.stringify(body),
  })

  if (!res.ok) {
    // 422: error de validación de Laravel; se muestra su primer mensaje tal cual
    if (res.status === 422) {
      const payload = (await res.json().catch(() => null)) as { message?: string; errors?: Record<string, string[]> } | null
      const first = payload?.errors ? Object.values(payload.errors)[0]?.[0] : undefined
      throw new ApiError(422, first ?? payload?.message ?? 'Revisa los datos.')
    }

    // En el login un 401 no es "sesión expirada", es simplemente que no hay sesión todavía
    if (path !== '/login') notifyIfSessionExpired(res.status)
    // 403 y 422 de abort() traen un mensaje para mostrar tal cual
    if (res.status === 403 || res.status === 422) {
      const payload = (await res.json().catch(() => null)) as { message?: string } | null
      if (payload?.message) throw new ApiError(res.status, payload.message)
    }
    throw new ApiError(res.status, `${method} /api${path} respondió ${res.status}`)
  }

  return res.json() as Promise<T>
}

// Sesión
export const login = (email: string, password: string) =>
  postJson<{ data: User }>('/login', { email, password }).then((r) => r.data)

export const logout = () => postJson<{ message: string }>('/logout')

export const fetchMe = (signal?: AbortSignal) => getJson<{ data: User }>('/me', signal).then((r) => r.data)

// Tema claro u oscuro del usuario
export const updateTheme = (theme: 'light' | 'dark') =>
  sendJson<{ data: User }>('PATCH', '/me/preferences', { theme }).then((r) => r.data)

// Fetchers estables (nivel de módulo) para usarlos con usePolling sin re-crear el efecto
export const fetchVehicles = (signal: AbortSignal) => getJson<Collection<Vehicle>>('/vehicles', signal).then((r) => r.data)

// Posición en vivo de cada unidad, directo de Traccar (sin pasar por la base). Solo para el mapa.
export const fetchLiveVehicles = (signal: AbortSignal) =>
  getJson<Collection<LivePosition>>('/vehicles/live', signal).then((r) => r.data)

// Servicios desde 1 h atrás (pueden seguir en curso) en adelante, los más próximos primero.
// El backend filtra y ordena; aquí solo se pide la ventana y el tope.
const UPCOMING_LOOKBACK_MS = 60 * 60 * 1000
const UPCOMING_LIMIT = 12

export const fetchScheduledServices = (signal: AbortSignal) => {
  const params = new URLSearchParams({
    from: new Date(Date.now() - UPCOMING_LOOKBACK_MS).toISOString(),
    per_page: String(UPCOMING_LIMIT),
  })

  return getJson<Paginated<ScheduledService>>(`/scheduled-services?${params}`, signal).then((r) => r.data)
}

// Zonas activas con su geometría, para dibujarlas en el mapa
export const fetchZones = (signal: AbortSignal) => getJson<Collection<MapZone>>('/zones', signal).then((r) => r.data)

// Recorrido completo de una unidad en un día de Cancún (YYYY-MM-DD), para el historial
export const fetchVehicleRoute = (vehicleId: number, date: string, signal?: AbortSignal) =>
  getJson<{ data: RouteDay }>(`/vehicles/${vehicleId}/route?date=${encodeURIComponent(date)}`, signal).then((r) => r.data)

// Reportes por rango de fechas de Cancún (YYYY-MM-DD). vehicleId null = todas las unidades.
export interface ReportFilters {
  from: string
  to: string
  vehicleId: number | null
}

// daily, trips y stops: cualquier usuario. Los demás son de la empresa (EkMira BASE): un
// admin primero elige un cliente con "Ver como".
export type ReportKind = 'daily' | 'trips' | 'stops' | 'geofence-visits' | 'distance' | 'alerts'

export const COMPANY_REPORTS: ReportKind[] = ['geofence-visits', 'distance', 'alerts']

// Página y filtros propios de cada reporte
export interface ReportPageOptions {
  page?: number
  minKm?: number // viajes
  geofenceId?: number | null // entradas y salidas
  alertType?: AlertType | null // alertas
}

function reportPath(kind: ReportKind, filters: ReportFilters, options: ReportPageOptions = {}, format?: 'csv' | 'xlsx'): string {
  const params = new URLSearchParams({ from: filters.from, to: filters.to })
  if (filters.vehicleId !== null) params.set('vehicle_id', String(filters.vehicleId))
  if (options.page && options.page > 1) params.set('page', String(options.page))
  if (options.minKm && options.minKm > 0) params.set('min_km', String(options.minKm))
  if (options.geofenceId) params.set('geofence_id', String(options.geofenceId))
  if (options.alertType) params.set('type', options.alertType)
  if (format) params.set('format', format)
  return `/reports/${kind}?${params}`
}

export const fetchDailyReport = (filters: ReportFilters, signal?: AbortSignal) =>
  getJson<Collection<DailyReportRow>>(reportPath('daily', filters), signal).then((r) => r.data)

export const fetchTripsReport = (filters: ReportFilters, options: ReportPageOptions, signal?: AbortSignal) =>
  getJson<TripsReport>(reportPath('trips', filters, options), signal)

export const fetchStopsReport = (filters: ReportFilters, options: ReportPageOptions, signal?: AbortSignal) =>
  getJson<StopsReport>(reportPath('stops', filters, options), signal)

export const fetchGeofenceVisitsReport = (filters: ReportFilters, options: ReportPageOptions, signal?: AbortSignal) =>
  getJson<GeofenceVisitsReport>(reportPath('geofence-visits', filters, options), signal)

export const fetchDistanceReport = (filters: ReportFilters, signal?: AbortSignal) =>
  getJson<DistanceReport>(reportPath('distance', filters), signal)

export const fetchAlertsReport = (filters: ReportFilters, options: ReportPageOptions, signal?: AbortSignal) =>
  getJson<AlertsReport>(reportPath('alerts', filters, options), signal)

// Dirección de descarga del CSV: un enlace normal, la cookie de sesión viaja sola.
// El CSV trae todo el periodo, sin paginar, con los mismos filtros (menos la página).
export const reportCsvUrl = (kind: ReportKind, filters: ReportFilters, options: ReportPageOptions = {}) =>
  `/api${reportPath(kind, filters, { ...options, page: 1 }, 'csv')}`

// Las hojas del reporte para armar el Excel en el navegador (lib/excel.ts)
export const fetchReportSheets = (kind: ReportKind, filters: ReportFilters, options: ReportPageOptions = {}) =>
  getJson<ReportSheets>(reportPath(kind, filters, { ...options, page: 1 }, 'xlsx'))

// Eventos por periodo. type null = todos; 'alerts' = exceso, parada larga y sin señal.
export type EventFilter = VehicleEventType | 'alerts' | null

export function fetchEvents(filters: ReportFilters, type: EventFilter, page: number, signal?: AbortSignal) {
  const params = new URLSearchParams({ from: filters.from, to: filters.to })
  if (filters.vehicleId !== null) params.set('vehicle_id', String(filters.vehicleId))
  if (type) params.set('type', type)
  if (page > 1) params.set('page', String(page))
  return getJson<EventsPage>(`/events?${params}`, signal)
}

// Operación de un día de Cancún (YYYY-MM-DD) armada con GPS. vehicleId null = todas.
export function fetchOperation(date: string, vehicleId: number | null, signal?: AbortSignal) {
  const params = new URLSearchParams({ date })
  if (vehicleId !== null) params.set('vehicle_id', String(vehicleId))
  return getJson<{ data: OperationDay }>(`/operations?${params}`, signal).then((r) => r.data)
}

// Confirmar qué fue un viaje. 'clear' borra la confirmación y vuelve a lo que diga el GPS.
export const reviewTrip = (tripId: number, status: ReviewStatus | 'clear', note: string | null) =>
  postJson<{ data: TripReview | null }>('/trip-reviews', { trip_id: tripId, status, note }).then((r) => r.data)

// Alta de un lugar desde el panel (solo administradores)
export const createPlace = (place: { name: string; latitude: number; longitude: number; type?: string; radius_m?: number }) =>
  postJson<{ data: { id: number; name: string; type: string; zone: string | null } }>('/places', place).then((r) => r.data)

// Viajes de hoy de las unidades del usuario. El backend corta el día en hora Cancún.
export const fetchTodayTrips = (signal: AbortSignal) => getJson<Collection<Trip>>('/trips', signal).then((r) => r.data)
// Panel de EkMira: empresas, unidades y usuarios de todos los clientes (solo admins)
export const fetchAdminCompanies = (signal?: AbortSignal) =>
  getJson<Collection<AdminCompany>>('/admin/companies', signal).then((r) => r.data)

export const fetchAdminCompany = (id: number, signal?: AbortSignal) =>
  getJson<{ data: AdminCompanyDetail }>(`/admin/companies/${id}`, signal).then((r) => r.data)

export interface CompanyInput {
  name: string
  legal_name?: string | null
  rfc?: string | null
  contact_name?: string | null
  contact_email?: string | null
  contact_phone?: string | null
  plan?: string | null
  monthly_price?: number | null
  operation_module?: boolean
  fuel_module?: boolean
  status?: 'active' | 'suspended'
  notes?: string | null
}

export const createCompany = (input: CompanyInput) =>
  postJson<{ data: AdminCompany }>('/admin/companies', input).then((r) => r.data)

export const updateCompany = (id: number, input: Partial<CompanyInput>) =>
  sendJson<{ data: AdminCompany }>('PATCH', `/admin/companies/${id}`, input).then((r) => r.data)

export const fetchUnassignedVehicles = (signal?: AbortSignal) =>
  getJson<Collection<AdminVehicle>>('/admin/vehicles?unassigned=1', signal).then((r) => r.data)

// Alta de unidad: {vehicle_id} asigna una que ya existe; {name, imei, plate} registra un equipo nuevo en Traccar
export const addCompanyVehicle = (
  companyId: number,
  input: { vehicle_id: number } | { name: string; imei: string; plate?: string | null },
) => postJson<{ data: AdminVehicle }>(`/admin/companies/${companyId}/vehicles`, input).then((r) => r.data)

export const updateAdminVehicle = (
  id: number,
  input: Partial<VehicleEditInput & { make: string | null; model: string | null; active: boolean; company_id: number | null }>,
) => sendJson<{ data: AdminVehicle }>('PATCH', `/admin/vehicles/${id}`, input).then((r) => r.data)

// Lo que el dueño (o el admin) cambia de una unidad: nombre, placas e ícono y color en el mapa
export interface VehicleEditInput {
  name: string
  plate: string | null
  icon: VehicleIcon
  color: string | null
  fuel_type?: FuelType | null
  fuel_tank_liters?: number | null
}

// El dueño de la empresa: sus unidades
export const fetchCompanyVehicles = (signal?: AbortSignal) =>
  getJson<Collection<AdminVehicle>>('/company/vehicles', signal).then((r) => r.data)

export const updateCompanyVehicle = (id: number, input: Partial<VehicleEditInput>) =>
  sendJson<{ data: AdminVehicle }>('PATCH', `/company/vehicles/${id}`, input).then((r) => r.data)

export const createAdminUser = (companyId: number, input: NewUserInput) =>
  postJson<{ data: AccountUser }>(`/admin/companies/${companyId}/users`, input).then((r) => r.data)

export const updateAdminUser = (id: number, input: { name?: string; role?: CompanyRole }) =>
  sendJson<{ data: AccountUser }>('PATCH', `/admin/users/${id}`, input).then((r) => r.data)

export const resetAdminUserPassword = (id: number, password: string) =>
  postJson<{ data: AccountUser }>(`/admin/users/${id}/reset-password`, { password }).then((r) => r.data)

export const deleteAdminUser = (id: number) => sendJson<{ message: string }>('DELETE', `/admin/users/${id}`)

// Alta de un usuario: la contraseña la escribe quien lo da de alta
export interface NewUserInput {
  name: string
  email: string
  role: CompanyRole
  password: string
}

// El admin ve el panel como una empresa; null regresa a ver todo
export const viewAsCompany = (companyId: number | null) =>
  postJson<{ data: { acting_company_id: number | null } }>('/admin/view-as', { company_id: companyId })

// El dueño de una empresa administra a sus usuarios
export const fetchCompanyUsers = (signal?: AbortSignal) =>
  getJson<Collection<AccountUser>>('/company/users', signal).then((r) => r.data)

export const createCompanyUser = (input: NewUserInput) =>
  postJson<{ data: AccountUser }>('/company/users', input).then((r) => r.data)

export const updateCompanyUser = (id: number, input: { name?: string; role?: CompanyRole }) =>
  sendJson<{ data: AccountUser }>('PATCH', `/company/users/${id}`, input).then((r) => r.data)

export const resetCompanyUserPassword = (id: number, password: string) =>
  postJson<{ data: AccountUser }>(`/company/users/${id}/reset-password`, { password }).then((r) => r.data)

export const deleteCompanyUser = (id: number) => sendJson<{ message: string }>('DELETE', `/company/users/${id}`)

// Alertas de la empresa: bandeja, reglas y geocercas
export interface AlertFilters {
  status: 'unread' | 'all'
  type: AlertType | null
  vehicleId: number | null
}

export function fetchAlerts(filters: AlertFilters, page: number, signal?: AbortSignal) {
  const params = new URLSearchParams({ status: filters.status, page: String(page) })
  if (filters.type) params.set('type', filters.type)
  if (filters.vehicleId) params.set('vehicle_id', String(filters.vehicleId))
  return getJson<AlertsPage>(`/alerts?${params}`, signal)
}

export const fetchUnreadAlerts = (signal?: AbortSignal) =>
  getJson<{ data: { unread: number } }>('/alerts/unread-count', signal).then((r) => r.data.unread)

export const markAlertRead = (id: number) => postJson<{ data: AlertRow }>(`/alerts/${id}/read`).then((r) => r.data)

export const markAllAlertsRead = () => postJson<{ data: { marked: number } }>('/alerts/read-all').then((r) => r.data)

export const fetchAlertRules = (signal?: AbortSignal) =>
  getJson<Collection<AlertRule>>('/alert-rules', signal).then((r) => r.data)

export const createAlertRule = (input: AlertRuleInput) =>
  postJson<{ data: AlertRule }>('/alert-rules', input).then((r) => r.data)

export const updateAlertRule = (id: number, input: AlertRuleInput | { active: boolean }) =>
  sendJson<{ data: AlertRule }>('PATCH', `/alert-rules/${id}`, input).then((r) => r.data)

export const deleteAlertRule = (id: number) => sendJson<{ message: string }>('DELETE', `/alert-rules/${id}`)

export const fetchGeofences = (signal?: AbortSignal) =>
  getJson<Collection<Geofence>>('/geofences', signal).then((r) => r.data)

export const createGeofence = (input: Partial<GeofenceInput> & Pick<GeofenceInput, 'name' | 'shape'>) =>
  postJson<{ data: Geofence }>('/geofences', input).then((r) => r.data)

export const updateGeofence = (id: number, input: Partial<GeofenceInput>) =>
  sendJson<{ data: Geofence }>('PATCH', `/geofences/${id}`, input).then((r) => r.data)

export const deleteGeofence = (id: number) => sendJson<{ message: string }>('DELETE', `/geofences/${id}`)


// Cobros con Stripe (panel de EkMira)
export const fetchBillingOverview = (signal?: AbortSignal) => getJson<BillingOverview>('/admin/billing', signal)

export const fetchCompanyBilling = (companyId: number, signal?: AbortSignal) =>
  getJson<{ data: BillingDetail }>(`/admin/companies/${companyId}/billing`, signal).then((r) => r.data)

export interface CheckoutInput {
  plan: BillingPlanKey
  units: number
  unit_price: number // sin IVA
  installation_price: number // sin IVA; 0 = no se cobra instalación
  email: string
}

// Link de la página de pago de Stripe: el cliente registra su tarjeta y paga el pago inicial
export const createCheckoutLink = (companyId: number, input: CheckoutInput) =>
  postJson<{ data: BillingRow }>(`/admin/companies/${companyId}/billing/checkout`, input).then((r) => r.data)

export const createAdminPortalLink = (companyId: number) =>
  postJson<{ data: { url: string } }>(`/admin/companies/${companyId}/billing/portal`).then((r) => r.data.url)

export const setCancelAtPeriodEnd = (companyId: number, cancel: boolean) =>
  postJson<{ data: BillingRow }>(`/admin/companies/${companyId}/billing/cancel`, { cancel }).then((r) => r.data)

export const changeBilledUnits = (companyId: number, units: number) =>
  postJson<{ data: BillingRow }>(`/admin/companies/${companyId}/billing/units`, { units }).then((r) => r.data)

// Mi suscripción (dueño de la empresa)
export const fetchMyBilling = (signal?: AbortSignal) =>
  getJson<{ data: MyBilling }>('/company/billing', signal).then((r) => r.data)

export const createMyPortalLink = () =>
  postJson<{ data: { url: string } }>('/company/billing/portal').then((r) => r.data.url)

// Módulo de Combustible: bitácora de cargas. Capturar y editar van como formulario (multipart)
// para poder llevar la foto del ticket; por eso editar también es POST.
export interface FuelLoadFilters {
  vehicleId: number | null
  from: string // YYYY-MM-DD, días de Cancún
  to: string
}

export function fetchFuelLoads(filters: FuelLoadFilters, signal?: AbortSignal) {
  const params = new URLSearchParams({ from: filters.from, to: filters.to })
  if (filters.vehicleId) params.set('vehicle_id', String(filters.vehicleId))
  return getJson<Collection<FuelLoad>>(`/fuel-loads?${params}`, signal).then((r) => r.data)
}

export interface FuelLoadInput {
  vehicle_id: number
  loaded_at: string // "2026-12-02T14:05", hora de Cancún
  liters: number
  amount: number | null
  full_tank: boolean | null // null = no se sabe
  odometer_km: number | null
  station: string | null
  notes: string | null
  photo: File | null
}

export function saveFuelLoad(input: FuelLoadInput, id?: number) {
  const form = new FormData()
  form.set('vehicle_id', String(input.vehicle_id))
  form.set('loaded_at', input.loaded_at)
  form.set('liters', String(input.liters))
  // Vacío = no se sabe (null)
  form.set('full_tank', input.full_tank === null ? '' : input.full_tank ? '1' : '0')
  // Vacío = null para Laravel (ConvertEmptyStringsToNull)
  form.set('amount', input.amount === null ? '' : String(input.amount))
  form.set('odometer_km', input.odometer_km === null ? '' : String(input.odometer_km))
  form.set('station', input.station ?? '')
  form.set('notes', input.notes ?? '')
  if (input.photo) form.set('photo', input.photo)

  return sendForm<{ data: FuelLoad }>(id ? `/fuel-loads/${id}` : '/fuel-loads', form).then((r) => r.data)
}

export const deleteFuelLoad = (id: number) => sendJson<{ data: null }>('DELETE', `/fuel-loads/${id}`)

export const fuelLoadPhotoUrl = (id: number) => `/api/fuel-loads/${id}/photo`

async function sendForm<T>(path: string, form: FormData): Promise<T> {
  await ensureCsrfCookie()

  // Sin Content-Type: el navegador lo pone con el boundary del multipart
  const res = await fetch(`/api${path}`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { Accept: 'application/json', 'X-XSRF-TOKEN': readCookie('XSRF-TOKEN') ?? '' },
    body: form,
  })

  if (!res.ok) {
    notifyIfSessionExpired(res.status)
    const payload = (await res.json().catch(() => null)) as { message?: string; errors?: Record<string, string[]> } | null
    const first = payload?.errors ? Object.values(payload.errors)[0]?.[0] : undefined
    if (res.status === 413) throw new ApiError(413, 'La foto pesa demasiado. Prueba con una más ligera.')
    throw new ApiError(res.status, first ?? payload?.message ?? `POST /api${path} respondió ${res.status}`)
  }

  return res.json() as Promise<T>
}
