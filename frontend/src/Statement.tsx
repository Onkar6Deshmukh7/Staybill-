/// <reference types="vite/client" />
import { useEffect, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { House, LogOut } from 'lucide-react'
import { request, money, date } from './model'

type Line = {
  id: number
  kind: string
  effective_on: string
  account: string
  amount_paise: number
  note: string
  payment_reference: string
  payment_method: string
  original_id?: number
  reconciliation_id?: number
  due_on: string
  bill_start: string
  bill_end: string
}
export type StatementData = {
  lines: Line[]
  balance: number
  settlements: { id: number; checkout_on: string; completed_at: string | null }[]
}
export function label(kind: string) {
  return kind
    .toLowerCase()
    .replaceAll('_', ' ')
    .replace(/^./, (s) => s.toUpperCase())
}
export const balanceText = (n: number) =>
  money(Math.abs(n)) + (n < 0 ? ' credit' : n > 0 ? ' payable' : ' settled')

export function Statement({ value, today }: { value: StatementData; today: string }) {
  const [filter, setFilter] = useState('All entries')
  const [offset, setOffset] = useState(0)
  const size = 50
  const settlement = value.settlements[0]
  const future = settlement
    ? 0
    : value.lines.filter((l) => l.effective_on > today).reduce((s, l) => s + l.amount_paise, 0)
  const lines = value.lines.filter(
    (l) =>
      filter === 'All entries' ||
      (filter === 'Deposits'
        ? l.account === 'DEPOSIT'
        : filter === 'Corrections'
          ? l.original_id || l.reconciliation_id
          : filter === 'Payments'
            ? ['PAYMENT', 'REFUND'].includes(l.kind)
            : l.kind === filter),
  )
  const sum = (predicate: (l: Line) => boolean) =>
    value.lines.filter(predicate).reduce((s, l) => s + l.amount_paise, 0)
  return (
    <>
      <section className="summary">
        <small>{settlement ? 'Checkout balance' : 'Current balance'}</small>
        <h2>{balanceText(value.balance - future)}</h2>
        {future !== 0 && <p>Next cycle · {balanceText(future)}</p>}
        <div className="terms">
          <span>
            Rent{' '}
            {money(
              sum(
                (l) =>
                  l.kind === 'RENT' || (l.note?.startsWith('RENT ·') && l.kind === 'ADJUSTMENT'),
              ),
            )}
          </span>
          <span>Electricity {money(sum((l) => !!l.bill_start))}</span>
          <span>
            Penalties{' '}
            {money(
              sum(
                (l) =>
                  l.kind === 'PENALTY' ||
                  (l.kind === 'ADJUSTMENT' && l.note?.startsWith('PENALTY ·')),
              ),
            )}
          </span>
          <span>
            Deposit collected {money(-sum((l) => l.account === 'DEPOSIT' && l.kind === 'PAYMENT'))}
          </span>
          <span>Deductions {money(sum((l) => l.kind === 'DEPOSIT_DEDUCTION'))}</span>
          <span>Credits {money(-sum((l) => l.kind === 'CREDIT'))}</span>
        </div>
        {settlement && (
          <strong>
            Checkout {date(settlement.checkout_on)} ·{' '}
            {settlement.completed_at ? 'Completed' : 'Awaiting settlement'}
          </strong>
        )}
      </section>
      <section>
        <div className="row tools">
          <h2>Ledger</h2>
          <select
            aria-label="Filter ledger"
            value={filter}
            onChange={(e) => {
              setOffset(0)
              setFilter(e.target.value)
            }}
          >
            {[
              'All entries',
              'Payments',
              'Deposits',
              'Corrections',
              'RENT',
              'ELECTRICITY',
              'PENALTY',
            ].map((f) => (
              <option key={f} value={f}>
                {f === f.toUpperCase() ? label(f) : f}
              </option>
            ))}
          </select>
        </div>
        {!lines.length && <p>No matching entries.</p>}
        {lines.length > size && (
          <div className="row bed">
            <button disabled={!offset} onClick={() => setOffset(offset - size)}>
              Newer
            </button>
            <small>
              {offset + 1}–{Math.min(offset + size, lines.length)} of {lines.length}
            </small>
            <button
              disabled={offset + size >= lines.length}
              onClick={() => setOffset(offset + size)}
            >
              Older
            </button>
          </div>
        )}
        {lines.slice(offset, offset + size).map((l) => (
          <div key={l.id} className="row bed">
            <div>
              <strong>{label(l.kind)}</strong>{' '}
              <small>
                #{l.id} · {date(l.effective_on)} · {label(l.account)}
                {l.kind === 'RENT' && l.due_on && ' · Due ' + date(l.due_on)}
                {l.original_id && ' · Adjusts #' + l.original_id}
                {l.reconciliation_id && ' · Review #' + l.reconciliation_id}
              </small>
              {l.bill_start && (
                <small>
                  Power · {date(l.bill_start)} to {date(l.bill_end)} (exclusive)
                </small>
              )}
              <small>
                {l.payment_method} {l.payment_reference} {l.note}
              </small>
            </div>
            <strong className={l.amount_paise < 0 ? 'credit' : ''}>{money(l.amount_paise)}</strong>
          </div>
        ))}
      </section>
    </>
  )
}

type Session = {
  role: 'Admin' | 'Resident'
  today: string
  person: { full_name: string; billing_anchor: string }
  statement: StatementData
  stays: {
    name: string
    label: string
    slot: number
    ends_on: string
    monthly_rent_paise: number
    required_deposit_paise: number
    exclusive: boolean
  }[]
}

// Fictional, in-memory example for visitors. No shared credential or database access.
function exampleStatement(): Session {
  const line = (id:number, kind:string, amount_paise:number, extras:Partial<Line>={}):Line => ({
    id, kind, amount_paise, effective_on:'2026-04-01',account:'OPERATING',note:'',
    payment_reference:'',payment_method:'',
    due_on:'',bill_start:'',bill_end:'',...extras,
  })
  const lines = [
    line(6,'ADJUSTMENT',200000,{note:'RENT · Exclusive occupancy from 16 April',effective_on:'2026-05-01',original_id:1,reconciliation_id:1}),
    line(5,'ADJUSTMENT',200000,{account:'DEPOSIT',note:'Deposit increase',effective_on:'2026-05-01',original_id:2,reconciliation_id:1}),
    line(4,'ELECTRICITY',45000,{bill_start:'2026-03-01',bill_end:'2026-04-01'}),
    line(3,'PAYMENT',-800000,{payment_reference:'EXAMPLE-03',payment_method:'UPI',effective_on:'2026-04-03'}),
    line(2,'DEPOSIT_CHARGE',400000,{account:'DEPOSIT'}),
    line(1,'RENT',800000,{due_on:'2026-04-07'}),
  ]
  return {role:'Resident',today:'2026-04-20',person:{full_name:'Anaya Rao',billing_anchor:'2026-03-01'},
    stays:[{name:'Maple House',label:'204',slot:1,ends_on:'',exclusive:true,monthly_rent_paise:1200000,required_deposit_paise:600000}],
    statement:{lines,settlements:[],balance:lines.reduce((n,l)=>n+l.amount_paise,0)}}
}

export function signOut() {
  sessionStorage.removeItem('access')
  window.location.reload()
}

function Gate({ admin }: { admin: ReactNode }) {
  const [sample,setSample]=useState(false)
  const [session, setSession] = useState<Session>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(!!sessionStorage.getItem('access'))
  async function login() {
    setBusy(true)
    try {
      setSession(await request('me'))
      setError('')
    } catch (e) {
      setSession(undefined)
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    const clear = () => {
      setSession(undefined)
      setError('Sign in again.')
    }
    window.addEventListener('unauthorized', clear)
    if (sessionStorage.getItem('access')) void login()
    return () => window.removeEventListener('unauthorized', clear)
  }, [])
  if (!session)
    return (
      <main className="signin">
        <section>
          <div className="brand">
            <span>
              <House />
            </span>
            StayBill
          </div>
          {import.meta.env.VITE_SHOW_SAMPLE==='true' && (
            <div>
              <p>Explore a resident ledger with fictional data.</p>
              <button disabled={busy} onClick={()=>{setSample(true);setSession(exampleStatement())}}>View demo</button>
            </div>
          )}
          <h1>Sign in</h1>
          <p>Use your admin or resident access key.</p>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              sessionStorage.setItem(
                'access',
                String(new FormData(e.currentTarget).get('key')).trim(),
              )
              void login()
            }}
          >
            <label>
              Access key
              <input type="password" autoComplete="current-password" name="key" required />
            </label>
            {error && <p role="alert">{error}</p>}
            <button className="primary" disabled={busy}>
              {busy ? 'Checking…' : 'Sign in'}
            </button>
          </form>
        </section>
      </main>
    )
  if (session.role === 'Admin') return admin
  const stay = session.stays[0]
  return (
    <main className="portal">
      {sample && <p>Read-only demo · Fictional account as of 20 April 2026</p>}
      <div className="row">
        <h1>{session.person.full_name}</h1>
        <button onClick={signOut}>
          <LogOut />
          Sign out
        </button>
      </div>
      <p>Original billing date · {date(session.person.billing_anchor)}</p>
      {stay && !stay.ends_on && (
        <section>
          <h2>
            {stay.name} · {stay.label} ·{' '}
            {stay.exclusive ? 'Exclusive occupancy' : 'Bed ' + stay.slot}
          </h2>
          <p>
            Monthly rent {money(stay.monthly_rent_paise)} · Required deposit{' '}
            {money(stay.required_deposit_paise)}
          </p>
        </section>
      )}
      <Statement value={session.statement} today={session.today} />
    </main>
  )
}
export function mount(admin: ReactNode) {
  createRoot(document.getElementById('root')!).render(<Gate admin={admin} />)
}
