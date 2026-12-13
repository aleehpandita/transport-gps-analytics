// Tipos de la API de Laravel, alineados con la respuesta real de cada Resource.

// Tipos GeoJSON: vienen con @types/leaflet (dependencia @types/geojson)
import type { MultiPolygon, Polygon } from 'geojson'

// PositionResource (también se usa en GET /api/vehicles/{id}/latest-position)
export interface LatestPosition {
  id: number
  latitude: number
  longitude: number
  speed: number // km/h: traccar:sync-positions ya convierte desde nudos
  course: number
  ignition: boolean | null
  motion: boolean | null
  valid: boolean
  device_time: string // ISO 8601 en UTC
  data_source: string // 'real' o 'synthetic'
}

// VehicleResource
export interface Vehicle {
  id: number
  name: string
  plate: string | null
  make: string | null
  model: string | null
  icon: VehicleIcon
  color: string | null // #rrggbb que eligió el cliente; null = verde de siempre
  active: boolean
  distance_today_km: number
  latest_position: LatestPosition | null
  current_zone: Zone | null // zona de la última posición (punto, polígono o área)
  stopped_since: string | null // ISO 8601 en UTC; null si la última posición va en movimiento
  active_alert?: ActiveAlert | null // alerta sin leer de las últimas 24 h: la unidad parpadea
}

// Cómo se dibuja la unidad en el mapa (vista desde arriba)
export type VehicleIcon = 'van' | 'sedan'

export interface ActiveAlert {
  id: number
  type: string
  message: string
  triggered_at: string
}

// GET /api/vehicles/live: última posición de cada unidad, leída directo de Traccar
export interface LivePosition {
  vehicle_id: number
  latitude: number
  longitude: number
  speed: number // km/h
  course: number // grados, 0 = norte
  ignition: boolean | null
  valid: boolean
  device_time: string // ISO 8601 en UTC
}

export interface Zone {
  id: number
  name: string
}

// ZoneResource (GET /api/zones): la zona completa, con lo necesario para dibujarla
export interface MapZone extends Zone {
  region: string | null
  is_airport: boolean
  requires_ferry_transfer: boolean
  time_from_airport_minutes: number | null
  latitude: number | null
  longitude: number | null
  geofence_radius_km: number | null
  geometry_type: string | null // 'Point', 'Polygon', 'MultiPolygon'...
  geometry: Polygon | MultiPolygon | null // solo en zonas de polígono
}

// TripResource
export interface Trip {
  id: number
  vehicle_id: number
  vehicle?: string // nombre de la unidad; solo viene en GET /api/trips
  started_at: string // ISO 8601 en UTC
  ended_at: string // ISO 8601 en UTC
  duration_seconds: number
  distance_km: number
  average_speed: number | null
  max_speed: number | null
  stops_count: number
  stopped_seconds: number
  origin_zone: string | null
  destination_zone: string | null
  // Lugar del catálogo donde empezó y terminó (lobby, terminal), si fue en uno.
  // Vienen en GET /api/trips y en el historial; en otros endpoints pueden no venir.
  origin_place?: string | null
  destination_place?: string | null
  data_source: string // 'real' o 'synthetic'
}

// ScheduledServiceResource: vehicle y destination_zone llegan como nombres, no como objetos
export interface ScheduledService {
  id: number
  vehicle_id: number
  vehicle: string | null
  destination_zone: string | null
  scheduled_at: string // ISO 8601 en UTC
  notes: string | null
}

// ResourceCollection simple: { data: [...] }
export interface Collection<T> {
  data: T[]
}

// ResourceCollection paginada: { data, links, meta }
export interface Paginated<T> extends Collection<T> {
  links: {
    first: string | null
    last: string | null
    prev: string | null
    next: string | null
  }
  meta: {
    current_page: number
    last_page: number
    per_page: number
    total: number
  }
}

// GET /api/me y POST /api/login: el usuario con sesión
export type CompanyRole = 'owner' | 'operator' | 'viewer'
export type UserRole = 'admin' | CompanyRole

export interface CompanyRef {
  id: number
  name: string
}

export interface User {
  id: number
  name: string
  email: string
  role: UserRole
  theme: 'light' | 'dark'
  can_edit: boolean // confirmar servicios y marcar viajes (todos menos solo lectura)
  // Módulo de Operación de la empresa que ve (en "Ver como", la del cliente). Sin él solo
  // tiene la BASE: no ve la pestaña Operación ni las Predicciones de llegada.
  has_operation: boolean
  // Módulo de Combustible, con la misma regla: sin él no ve la pestaña Combustible
  has_fuel: boolean
  company: CompanyRef | null
  acting_company: CompanyRef | null // solo admins: la empresa que está viendo como cliente
}

// Cuentas por empresa: usuarios que administra el admin o el dueño de la empresa
export interface AccountUser {
  id: number
  name: string
  email: string
  role: UserRole
  company_id: number | null
  created_at: string | null
}

// GET /api/admin/*: panel de EkMira
export type SignalStatus = 'ok' | 'no_signal' | 'never'

export interface AdminVehicle {
  id: number
  company_id: number | null
  name: string
  plate: string | null
  imei: string | null
  make: string | null
  model: string | null
  icon: VehicleIcon
  color: string | null
  fuel_type: FuelType | null
  fuel_tank_liters: number | null // tamaño del tanque, para revisar cargas que no caben
  active: boolean
  traccar_device_id: number | null
  last_report_at: string | null
  signal: SignalStatus
}

export interface AdminCompany {
  id: number
  name: string
  legal_name: string | null
  rfc: string | null
  contact_name: string | null
  contact_email: string | null
  contact_phone: string | null
  plan: string | null
  monthly_price: number | null
  operation_module: boolean // contrató el módulo de Operación, además de la BASE
  fuel_module: boolean // contrató el módulo de Combustible
  status: 'active' | 'suspended'
  notes: string | null
  created_at: string | null
  vehicles_count?: number
  vehicles_without_signal?: number
  users_count?: number
  last_report_at?: string | null
}

export interface AdminCompanyDetail extends AdminCompany {
  vehicles: AdminVehicle[]
  users: AccountUser[]
}

// GET /api/vehicles/{id}/route?date=...: el recorrido de un día para el historial.
// Cada posición es [timestamp en segundos, latitud, longitud, km/h, rumbo en grados].
export type RoutePoint = [number, number, number, number, number]

export interface RouteTrip extends Trip {
  origin_place: string | null // en el historial siempre vienen
  destination_place: string | null
}

export interface RouteDay {
  date: string // YYYY-MM-DD, día de Cancún
  points: RoutePoint[]
  trips: RouteTrip[]
}

// GET /api/reports/*: reportes por rango de fechas (horas en ISO 8601 UTC, fechas de Cancún)
export interface DailyReportRow {
  vehicle_id: number
  vehicle: string
  date: string // YYYY-MM-DD
  trips: number // sin contar movimientos de menos de 2 km
  km: number
  driving_seconds: number
  first_start: string
  last_end: string
  workday_seconds: number // de la primera salida a la última llegada
  stops: number
  stopped_seconds: number
  max_speed: number
}

export interface TripReportRow {
  id: number
  vehicle_id: number
  vehicle: string
  started_at: string
  ended_at: string
  duration_seconds: number
  distance_km: number
  max_speed: number | null
  origin_zone: string | null
  destination_zone: string | null
  origin_place: string | null
  destination_place: string | null
}

export interface StopReportRow {
  vehicle_id: number
  vehicle: string
  started_at: string
  ended_at: string
  duration_seconds: number
  place: string | null
  zone: string | null
}

// Viajes y paradas vienen paginados, con los totales de TODO el periodo (no de la página)
export interface PageMeta {
  current_page: number
  last_page: number
  per_page: number
  total: number
}

export interface ReportPage<T, Totals> {
  data: T[]
  meta: PageMeta
  totals: Totals
}

export interface TripReportTotals {
  trips: number
  km: number
  duration_seconds: number
  short_trips: number // movimientos de menos de 2 km en el periodo, se muestren o no
}

export interface StopReportTotals {
  stops: number
  duration_seconds: number
}

export type TripsReport = ReportPage<TripReportRow, TripReportTotals>
export type StopsReport = ReportPage<StopReportRow, StopReportTotals>

// GET /api/reports/geofence-visits: entradas y salidas de las geocercas del cliente
export interface GeofenceVisitRow {
  id: number
  vehicle_id: number
  vehicle: string
  geofence_id: number
  geofence: string
  color: string | null
  entered_at: string
  exited_at: string | null // null: sigue dentro
  duration_seconds: number // si sigue dentro, hasta ahora
  started_inside: boolean // ya estaba dentro al empezar el registro: la entrada es aproximada
  inside: boolean
}

export interface GeofenceVisitSummaryRow {
  vehicle_id: number
  vehicle: string
  geofence_id: number
  geofence: string
  visits: number
  duration_seconds: number
  average_seconds: number
}

export interface GeofenceVisitsReport extends ReportPage<GeofenceVisitRow, { visits: number; duration_seconds: number }> {
  summary: GeofenceVisitSummaryRow[]
  geofences: { id: number; name: string; color: string | null }[]
}

// GET /api/reports/distance: km por unidad y día de toda la flota (días sin movimiento en 0)
export interface DistanceRow {
  vehicle_id: number
  vehicle: string
  km: Record<string, number> // por día YYYY-MM-DD
  trips: Record<string, number>
  total_km: number
  total_trips: number
  active_days: number
  average_km: number // por día con movimiento
}

export interface DistanceReport {
  days: string[]
  data: DistanceRow[]
  totals: { km: number; trips: number; by_day: Record<string, number> }
}

// GET /api/reports/alerts: alertas por unidad y tipo, y la lista paginada
export interface AlertReportRow {
  id: number
  vehicle_id: number
  vehicle: string
  type: AlertType
  type_label: string
  rule: string | null
  triggered_at: string
  message: string
  value: number | null
  latitude: number
  longitude: number
}

export interface AlertsReport extends ReportPage<AlertReportRow, { by_type: Partial<Record<AlertType, number>>; total: number }> {
  types: { type: AlertType; label: string }[] // solo los tipos que salieron en el periodo
  summary: { vehicle_id: number; vehicle: string; counts: Partial<Record<AlertType, number>>; total: number }[]
}

// format=xlsx: las hojas del reporte; el panel arma el archivo
export interface ReportSheets {
  filename: string
  sheets: { name: string; headers: string[]; rows: (string | number | null)[][] }[]
}

// GET /api/events: eventos de las unidades, del más reciente al más viejo
export type VehicleEventType = 'zone_enter' | 'zone_exit' | 'place_visit' | 'overspeed' | 'long_stop' | 'signal_lost'

export interface VehicleEventRow {
  id: number
  vehicle_id: number
  vehicle: string
  type: VehicleEventType
  started_at: string // ISO 8601 UTC
  ended_at: string | null // null: sigue pasando (exceso, parada, sin señal, visita en curso)
  duration_seconds: number | null
  latitude: number
  longitude: number
  zone: string | null
  place: string | null
  value: number | null // velocidad máxima en un exceso
  data: Record<string, number> | null
}

export interface EventsPage {
  data: VehicleEventRow[]
  meta: PageMeta
  counts: Partial<Record<VehicleEventType, number>> // del periodo completo, sin el filtro de tipo
}

// GET /api/operations?date=: la operación del día armada solo con GPS
export type LegKind = 'llegada' | 'salida' | 'traslado' | 'regreso' | 'posicionamiento' | 'maniobra'

// probable: el patrón es claro; por_confirmar: algo es dudoso (ver reasons); confirmado: lo marcó una persona
export type ServiceStatus = 'probable' | 'por_confirmar' | 'confirmado'

// Lo que puede marcar quien opera
export type ReviewStatus = 'service' | 'empty' | 'no_show' | 'personal'

export interface TripReview {
  status: ReviewStatus
  note: string | null
  by: string | null
  at: string
}

export interface OperationService {
  trip_id: number
  vehicle_id: number
  vehicle: string
  // traslado: entre dos puntos sin aeropuerto; otro: marcado a mano; no_show: fue, esperó y no fue al aeropuerto
  type: 'llegada' | 'salida' | 'traslado' | 'no_show' | 'otro'
  status: ServiceStatus
  reasons: string[]
  review: TripReview | null
  hotel: string | null // null: punto sin nombre todavía (ver unnamed)
  hotel_latitude: number
  hotel_longitude: number
  terminal: string | null
  reached_hotel_at: string | null // salida: cuándo llegó por los pasajeros
  left_at: string // llegada: salió del aeropuerto; salida: salió del hotel
  arrived_at: string // llegada: llegó al hotel; salida: llegó al aeropuerto
  wait_seconds: number | null // salida: espera en el hotel
  stay_seconds: number | null // llegada: cuánto se quedó en el hotel
  km: number
}

export interface OperationLeg {
  trip_id: number
  vehicle_id: number
  vehicle: string
  kind: LegKind
  status: ServiceStatus | null // null: movimiento vacío sin confirmar
  review: TripReview | null
  with_passengers: boolean
  started_at: string
  ended_at: string
  km: number
  origin: string | null
  destination: string | null
}

export interface UnnamedSpot {
  latitude: number
  longitude: number
  first_seen_at: string
  services: number
  suggestion: { name: string; distance_m: number } | null // hotel de OpenStreetMap más cercano
}

export interface OperationDay {
  date: string
  summary: {
    arrivals: number
    departures: number
    pending: number
    confirmed: number
    km_with_passengers: number
    km_pending: number // dudosos: no cuentan como km con pasajeros hasta confirmarlos
    km_empty: number
    vehicles: number
    first_start: string | null
    last_end: string | null
  }
  services: OperationService[]
  legs: OperationLeg[]
  unnamed: UnnamedSpot[]
}
// Alertas configurables por empresa (fase 2)
export type AlertType = 'overspeed' | 'geofence_exit' | 'geofence_enter' | 'long_stop' | 'signal_lost' | 'after_hours' | 'crash'

export interface AlertRow {
  id: number
  type: AlertType
  type_label: string
  rule: { id: number; name: string } | null
  vehicle: { id: number; name: string } | null
  triggered_at: string // ISO 8601
  latitude: number
  longitude: number
  value: number | null
  message: string
  read_at: string | null
  email_status: 'sent' | 'failed' | 'skipped' | null
}

export interface AlertsPage {
  data: AlertRow[]
  meta: PageMeta & { unread: number }
}

export interface AlertRuleSettings {
  speed_kmh?: number
  seconds?: number
  minutes?: number
  geofence_id?: number
  except_in_geofences?: boolean
}

export interface AlertRule {
  id: number
  name: string
  type: AlertType
  settings: AlertRuleSettings
  vehicle_ids: number[] | null // null = todas las unidades
  days: number[] // 1 = lunes ... 7 = domingo
  time_from: string | null // HH:MM, hora de Cancún
  time_to: string | null
  repeat_minutes: number
  emails: string[]
  active: boolean
}

export type AlertRuleInput = Omit<AlertRule, 'id'>

export type GeofenceShape = 'circle' | 'polygon'

export interface Geofence {
  id: number
  name: string
  shape: GeofenceShape
  latitude: number
  longitude: number
  radius_m: number | null
  points: [number, number][] | null
  color: string
}

export type GeofenceInput = Omit<Geofence, 'id'>

// Cobros con Stripe (GET /api/admin/billing y /api/company/billing)
export type BillingStatus = 'none' | 'pending' | 'active' | 'past_due' | 'unpaid' | 'canceled'
export type BillingPlanKey = 'founder' | 'normal'

export interface BillingPlan {
  key: BillingPlanKey
  label: string
  unit_price: number // por unidad, sin IVA
  installation_price: number // por unidad, sin IVA
}

export interface BillingPayment {
  id: number
  status: 'paid' | 'failed'
  amount: number // con IVA
  description: string | null
  invoice_url: string | null
  failure_message: string | null
  occurred_at: string | null
}

export interface BillingRow {
  id: number
  name: string
  contact_email: string | null
  status: 'active' | 'suspended'
  auto_suspended: boolean // la suspendió el sistema por falta de pago
  vehicles_count: number | null
  billing_status: BillingStatus
  billing_plan: BillingPlanKey | null
  plan_label: string | null
  billed_units: number | null
  unit_price: number | null
  installation_price: number | null
  monthly_total: number | null // con IVA
  cancel_at_period_end: boolean
  current_period_end: string | null // siguiente cobro
  billing_started_at: string | null
  has_customer: boolean
  has_subscription: boolean
  checkout_url: string | null // link de alta vigente
  checkout_expires_at: string | null
  initial_total: number | null // pago inicial del link vigente, con IVA
  last_payment: BillingPayment | null
}

export interface BillingDetail extends BillingRow {
  payments: BillingPayment[]
}

export interface BillingOverview {
  data: BillingRow[]
  summary: {
    stripe_configured: boolean
    active: number
    past_due: number
    pending: number
    monthly_total: number
    collected_this_month: number
  }
  plans: BillingPlan[]
  iva: number
}

export interface MyBilling {
  billing_status: BillingStatus
  plan_label: string | null
  billed_units: number | null
  monthly_total: number | null
  current_period_end: string | null
  cancel_at_period_end: boolean
  can_manage: boolean
  payments: Pick<BillingPayment, 'id' | 'amount' | 'description' | 'invoice_url' | 'occurred_at'>[]
}

// Módulo de Combustible: una carga (el ticket de la gasolinera)
export type FuelType = 'gasoline' | 'diesel'

// over_capacity: más litros de los que caben en el tanque; moving: a la hora del ticket la
// unidad iba andando; no_gps: no hay posición del GPS cerca de esa hora
export type FuelCheck = 'over_capacity' | 'moving' | 'no_gps'

export interface FuelLoad {
  id: number
  vehicle_id: number
  vehicle: string | null
  loaded_at: string // ISO, UTC
  liters: number
  amount: number | null
  price_per_liter: number | null
  full_tank: boolean | null // ¿llenaron el tanque? null = no se sabe
  odometer_km: number | null
  station: string | null
  notes: string | null
  has_photo: boolean
  // Posición del GPS más cercana a la hora del ticket
  gps: { latitude: number; longitude: number; time: string; speed: number; gap_seconds: number } | null
  checks: FuelCheck[]
  by: string | null
  created_at: string | null
}
