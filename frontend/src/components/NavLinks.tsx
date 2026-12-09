// Navegación entre las páginas del panel. La página actual se marca y no es enlace.
// Los enlaces de administración dependen del rol: Clientes y Cobros para el equipo de EkMira,
// Usuarios para el dueño de una empresa. Operación solo aparece si la empresa contrató
// ese módulo, y Combustible igual.

import { useEffect, useState } from 'react'
import { fetchUnreadAlerts, updateTheme, viewAsCompany } from '../lib/apiClient'
import { applyTheme, currentTheme, type Theme } from '../lib/theme'
import type { User } from '../types/api'

export type Page = 'live' | 'history' | 'operation' | 'fuel' | 'reports' | 'events' | 'alerts' | 'clients' | 'billing' | 'users'

interface NavLink {
  page: Page
  href: string
  label: string
  icon: string
  visible?: (user: User) => boolean
}

const LINKS: NavLink[] = [
  {
    page: 'live',
    href: '#/',
    label: 'Mapa en vivo',
    // Pin de ubicación
    icon: 'M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21Z M12 7a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z',
  },
  {
    page: 'history',
    href: '#/historial',
    label: 'Historial',
    // Reloj con flecha hacia atrás
    icon: 'M3 12a9 9 0 1 0 3-6.7L3 8 M3 3v5h5 M12 7v5l3 2',
  },
  {
    page: 'operation',
    href: '#/operacion',
    label: 'Operación',
    // Tablilla con lista
    icon: 'M9 4h6v3H9z M9 5H6v16h12V5h-3 M9 11h6 M9 15h6',
    // Módulo aparte de la BASE: solo si la empresa lo contrató
    visible: (user) => user.has_operation,
  },
  {
    page: 'fuel',
    href: '#/combustible',
    label: 'Combustible',
    // Bomba de gasolina
    icon: 'M4 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16 M3 21h12 M7 8h4 M14 11h2a2 2 0 0 1 2 2v3a1.5 1.5 0 0 0 3 0V8l-3-3',
    // Módulo aparte de la BASE: solo si la empresa lo contrató
    visible: (user) => user.has_fuel,
  },
  {
    page: 'reports',
    href: '#/reportes',
    label: 'Reportes',
    // Hoja con barras
    icon: 'M4 20V10 M10 20V4 M16 20v-7 M22 20H2',
  },
  {
    page: 'events',
    href: '#/eventos',
    label: 'Eventos',
    // Lista
    icon: 'M8 6h13 M8 12h13 M8 18h13 M3 6h.01 M3 12h.01 M3 18h.01',
  },
  {
    page: 'alerts',
    href: '#/alertas',
    label: 'Alertas',
    // Campana
    icon: 'M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9 M10.3 21a1.9 1.9 0 0 0 3.4 0',
  },
  {
    page: 'clients',
    href: '#/clientes',
    label: 'Clientes',
    // Edificio
    icon: 'M4 21V5l8-3v19 M12 21h8V9l-8-3 M7 9h2 M7 13h2 M7 17h2 M15 13h2 M15 17h2',
    visible: (user) => user.role === 'admin',
  },
  {
    page: 'billing',
    href: '#/cobros',
    label: 'Cobros',
    // Tarjeta
    icon: 'M2 7a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2Z M2 10h20 M6 15h4',
    visible: (user) => user.role === 'admin',
  },
  {
    page: 'users',
    href: '#/usuarios',
    label: 'Mi empresa',
    // Personas
    icon: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M22 21v-2a4 4 0 0 0-3-3.9 M16 3.1a4 4 0 0 1 0 7.8',
    visible: (user) => user.role === 'owner',
  },
]

// Cada cuánto se revisa si hay alertas nuevas para el número del menú
const UNREAD_REFRESH_MS = 60_000

function useUnreadAlerts(user?: User): number {
  const [unread, setUnread] = useState(0)
  // Solo quien ve una empresa tiene bandeja (un admin, cuando está "viendo como")
  const enabled = Boolean(user && (user.company || user.acting_company))

  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    const load = () =>
      fetchUnreadAlerts(controller.signal)
        .then(setUnread)
        .catch(() => {})
    load()
    const id = window.setInterval(load, UNREAD_REFRESH_MS)
    return () => {
      controller.abort()
      window.clearInterval(id)
    }
  }, [enabled])

  return enabled ? unread : 0
}

export function NavLinks({ current, user }: { current: Page; user?: User }) {
  const links = LINKS.filter((link) => !link.visible || (user && link.visible(user)))
  const unread = useUnreadAlerts(user)

  return (
    <nav aria-label="Secciones" className="flex flex-wrap items-center gap-2">
      {user?.acting_company && <ViewingAs name={user.acting_company.name} />}
      {links.map((link) => {
        const active = link.page === current
        const icon = (
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d={link.icon} />
          </svg>
        )

        return active ? (
          <span
            key={link.page}
            aria-current="page"
            className="inline-flex items-center gap-2 rounded-md bg-surface-raised px-3 py-1.5 font-medium"
          >
            {icon}
            {link.label}
            {link.page === 'alerts' && <UnreadBadge count={unread} />}
          </span>
        ) : (
          <a
            key={link.page}
            href={link.href}
            className="inline-flex items-center gap-2 rounded-md border border-ok/50 bg-ok/15 px-3 py-1.5 font-medium text-ok transition-colors hover:bg-ok/25 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ok"
          >
            {icon}
            {link.label}
            {link.page === 'alerts' && <UnreadBadge count={unread} />}
          </a>
        )
      })}
      {user && <ThemeToggle initial={user.theme} />}
    </nav>
  )
}

// Sol / luna: cambia todo el panel y el mapa al momento y lo guarda para este usuario
function ThemeToggle({ initial }: { initial: Theme }) {
  const [theme, setTheme] = useState<Theme>(() => (document.documentElement.dataset.theme ? currentTheme() : initial))
  const next: Theme = theme === 'dark' ? 'light' : 'dark'

  function toggle() {
    applyTheme(next)
    setTheme(next)
    // Si no se guarda (sin red), en este navegador se queda igual; no vale la pena avisar
    updateTheme(next).catch(() => undefined)
  }

  return (
    <button
      type="button"
      onClick={toggle}
      title={next === 'dark' ? 'Cambiar a oscuro' : 'Cambiar a claro'}
      aria-label={next === 'dark' ? 'Cambiar a tema oscuro' : 'Cambiar a tema claro'}
      className="inline-flex h-[34px] w-[34px] items-center justify-center rounded-md border border-line text-ink-muted hover:bg-surface-raised hover:text-ink"
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {theme === 'dark' ? (
          // Sol: estás en oscuro, pásate a claro
          <path d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z M12 2v2 M12 20v2 M4.9 4.9l1.4 1.4 M17.7 17.7l1.4 1.4 M2 12h2 M20 12h2 M4.9 19.1l1.4-1.4 M17.7 6.3l1.4-1.4" />
        ) : (
          // Luna: estás en claro, pásate a oscuro
          <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z" />
        )}
      </svg>
    </button>
  )
}
function UnreadBadge({ count }: { count: number }) {
  if (count === 0) return null
  return (
    <span className="rounded-full bg-late px-1.5 text-xs font-semibold text-white tabular-nums" aria-label={`${count} sin leer`}>
      {count > 99 ? '99+' : count}
    </span>
  )
}

// Un admin viendo el panel como un cliente: siempre visible para no confundirse de empresa
function ViewingAs({ name }: { name: string }) {
  const [busy, setBusy] = useState(false)

  async function stop() {
    setBusy(true)
    try {
      await viewAsCompany(null)
    } finally {
      window.location.hash = '#/clientes'
      window.location.reload()
    }
  }

  return (
    <span className="inline-flex items-center gap-2 rounded-md border border-risk/50 bg-risk/15 px-3 py-1.5 text-risk">
      Viendo como <strong className="font-semibold">{name}</strong>
      <button type="button" onClick={stop} disabled={busy} className="underline hover:no-underline disabled:opacity-60">
        Salir
      </button>
    </span>
  )
}
