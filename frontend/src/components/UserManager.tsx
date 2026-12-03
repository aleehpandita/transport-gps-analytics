import { useState, type FormEvent } from 'react'
import type { NewUserInput } from '../lib/apiClient'
import { COMPANY_ROLES, ROLE_LABEL } from '../lib/roles'
import type { AccountUser, CompanyRole } from '../types/api'

// Alta y administración de usuarios de una empresa. Lo usan el panel de EkMira (cualquier
// empresa) y el dueño de cada empresa (la suya); cambia solo a qué API llama.
// La contraseña la escribe quien da de alta o cambia la contraseña; al guardar se muestran
// el correo y la contraseña con un botón para copiarlos y mandarlos por WhatsApp.

export interface UserActions {
  create: (input: NewUserInput) => Promise<AccountUser>
  update: (id: number, input: { role: CompanyRole }) => Promise<AccountUser>
  resetPassword: (id: number, password: string) => Promise<AccountUser>
  remove: (id: number) => Promise<unknown>
}

interface UserManagerProps {
  users: AccountUser[]
  actions: UserActions
  currentUserId: number
  onChanged: () => void
}

const MIN_PASSWORD = 8
const PANEL_URL = 'https://app.ekmira.com'

const input = 'rounded-md border border-line bg-surface-raised px-3 py-1.5 text-ink'
const button = 'rounded-md border border-line px-2.5 py-1 text-ink-muted hover:bg-surface-raised disabled:opacity-60'
const primary = 'rounded-md border border-ok/50 bg-ok/15 px-3 py-1.5 font-medium text-ok hover:bg-ok/25 disabled:opacity-60'

// Campo de contraseña visible (quien la escribe la va a entregar) con opción de ocultarla
function PasswordInput({
  value,
  onChange,
  autoFocus,
  label,
}: {
  value: string
  onChange: (v: string) => void
  autoFocus?: boolean
  label: string
}) {
  const [shown, setShown] = useState(true)
  return (
    <span className="flex items-center gap-1">
      <input
        required
        minLength={MIN_PASSWORD}
        maxLength={100}
        type={shown ? 'text' : 'password'}
        autoComplete="new-password"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        autoFocus={autoFocus}
        aria-label={label}
        placeholder={`Mínimo ${MIN_PASSWORD} caracteres`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`${input} font-mono`}
      />
      <button type="button" onClick={() => setShown((s) => !s)} className={button}>
        {shown ? 'Ocultar' : 'Ver'}
      </button>
    </span>
  )
}

export function UserManager({ users, actions, currentUserId, onChanged }: UserManagerProps) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<CompanyRole>('operator')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Usuario al que se le está escribiendo una contraseña nueva
  const [editingId, setEditingId] = useState<number | null>(null)
  const [newPassword, setNewPassword] = useState('')
  // Datos de acceso recién guardados, para copiarlos y entregarlos
  const [issued, setIssued] = useState<{ email: string; password: string } | null>(null)
  const [copied, setCopied] = useState(false)

  async function run(task: () => Promise<unknown>) {
    setBusy(true)
    setError(null)
    try {
      await task()
      onChanged()
      return true
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo guardar.')
      return false
    } finally {
      setBusy(false)
    }
  }

  function showIssued(userEmail: string, userPassword: string) {
    setIssued({ email: userEmail, password: userPassword })
    setCopied(false)
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    const typed = password
    const user = { name: name.trim(), email: email.trim().toLowerCase(), role, password: typed }
    const ok = await run(() => actions.create(user))
    if (ok) {
      showIssued(user.email, typed)
      setName('')
      setEmail('')
      setPassword('')
    }
  }

  async function savePassword(e: FormEvent, u: AccountUser) {
    e.preventDefault()
    const typed = newPassword
    const ok = await run(() => actions.resetPassword(u.id, typed))
    if (ok) {
      showIssued(u.email, typed)
      setEditingId(null)
      setNewPassword('')
    }
  }

  async function copyIssued() {
    if (!issued) return
    const text = `Tu acceso a EkMira\nPanel: ${PANEL_URL}\nCorreo: ${issued.email}\nContraseña: ${issued.password}`
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
    } catch {
      setError('No se pudo copiar. Selecciona el texto y cópialo a mano.')
    }
  }

  return (
    <div className="flex flex-col gap-4 text-sm">
      {issued && (
        <div role="status" className="rounded-md border border-ok/50 bg-ok/10 px-4 py-3 text-ink">
          <p className="font-medium">Listo. Estos son los datos para entrar:</p>
          <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
            <dt className="text-ink-muted">Panel</dt>
            <dd className="font-mono select-all">{PANEL_URL}</dd>
            <dt className="text-ink-muted">Correo</dt>
            <dd className="font-mono select-all">{issued.email}</dd>
            <dt className="text-ink-muted">Contraseña</dt>
            <dd className="font-mono text-base font-medium select-all">{issued.password}</dd>
          </dl>
          <div className="mt-3 flex gap-2">
            <button type="button" onClick={copyIssued} className={primary}>
              {copied ? 'Copiado ✓' : 'Copiar datos'}
            </button>
            <button type="button" onClick={() => setIssued(null)} className={button}>
              Cerrar
            </button>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="rounded-md border border-late/40 bg-late/10 px-3 py-2 text-late">
          {error}
        </p>
      )}

      <div className="-mx-4 overflow-x-auto px-4">
      <table className="w-full min-w-[560px] text-left">
        <thead className="text-ink-muted">
          <tr>
            <th className="px-3 py-2 font-normal">Nombre</th>
            <th className="px-3 py-2 font-normal">Correo</th>
            <th className="px-3 py-2 font-normal">Rol</th>
            <th className="px-3 py-2" />
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {users.length === 0 && (
            <tr>
              <td colSpan={4} className="px-3 py-3 text-ink-muted">
                Todavía no hay usuarios.
              </td>
            </tr>
          )}
          {users.map((u) => {
            const self = u.id === currentUserId
            const editing = editingId === u.id
            return (
              <tr key={u.id} className="align-top">
                <td className="px-3 py-2">{u.name}</td>
                <td className="px-3 py-2 text-ink-muted">{u.email}</td>
                <td className="px-3 py-2">
                  {self || u.role === 'admin' ? (
                    ROLE_LABEL[u.role]
                  ) : (
                    <select
                      value={u.role}
                      disabled={busy}
                      aria-label={`Rol de ${u.name}`}
                      onChange={(e) => run(() => actions.update(u.id, { role: e.target.value as CompanyRole }))}
                      className={input}
                    >
                      {COMPANY_ROLES.map((r) => (
                        <option key={r.role} value={r.role}>
                          {r.label}
                        </option>
                      ))}
                    </select>
                  )}
                </td>
                <td className="px-3 py-2 text-right whitespace-nowrap">
                  {editing ? (
                    <form onSubmit={(e) => savePassword(e, u)} className="flex items-center justify-end gap-2">
                      <PasswordInput
                        value={newPassword}
                        onChange={setNewPassword}
                        autoFocus
                        label={`Contraseña nueva de ${u.name}`}
                      />
                      <button type="submit" disabled={busy} className={primary}>
                        Guardar
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(null)
                          setNewPassword('')
                        }}
                        className={button}
                      >
                        Cancelar
                      </button>
                    </form>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setEditingId(u.id)
                          setNewPassword('')
                          setError(null)
                        }}
                        className={button}
                      >
                        Cambiar contraseña
                      </button>
                      {!self && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            if (window.confirm(`¿Eliminar a ${u.name}? Ya no podrá entrar al panel.`)) run(() => actions.remove(u.id))
                          }}
                          className={`${button} ml-2 hover:text-late`}
                        >
                          Eliminar
                        </button>
                      )}
                    </>
                  )}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      </div>

      <form onSubmit={submit} className="flex flex-wrap items-end gap-3 border-t border-line pt-4">
        <label className="flex flex-col gap-1">
          <span className="text-ink-muted">Nombre</span>
          <input required value={name} onChange={(e) => setName(e.target.value)} className={input} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-ink-muted">Correo</span>
          <input
            required
            type="email"
            autoCapitalize="off"
            autoCorrect="off"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className={input}
          />
        </label>
        <div className="flex flex-col gap-1">
          <span className="text-ink-muted">Contraseña</span>
          <PasswordInput value={password} onChange={setPassword} label="Contraseña" />
        </div>
        <label className="flex flex-col gap-1">
          <span className="text-ink-muted">Rol</span>
          <select value={role} onChange={(e) => setRole(e.target.value as CompanyRole)} className={input}>
            {COMPANY_ROLES.map((r) => (
              <option key={r.role} value={r.role}>
                {r.label}: {r.help}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" disabled={busy} className={primary}>
          Dar de alta
        </button>
      </form>
    </div>
  )
}
