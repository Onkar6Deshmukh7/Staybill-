import { useEffect, useState, type FormEvent } from 'react'
import { inventory, date, money, request, type Housing } from './model'
import { BillSummary, LedgerLines, label, balanceText, type StatementData } from './Statement'
import Reviews from './Reviews'

export type Bill = {
  id: number
  room_id: number
  starts_on: string
  ends_on: string
  amount_paise: number
}
export type Preview = {
  id: number
  revision: string
  reason: string
  correction: string
  changes: string
  approved_at: string
  cancelled_at: string
}
type Finance = {
  bills: Bill[]
  penalty: number
  revision: number
  previews: Preview[]
  balances: {
    id: number
    total: number
    current: number
    checkout_on: string
    completed_at: string
  }[]
}

export function amount(form: FormData, key = 'amount') {
  return Math.round(Number(form.get(key)) * 100)
}
export function Price({
  title = 'Amount (₹)',
  value,
  name = 'amount',
  zero = false,
}: {
  title?: string
  value?: number
  name?: string
  zero?: boolean
}) {
  return (
    <label>
      {title}
      <input
        name={name}
        type="number"
        min={zero ? 0 : 0.01}
        step="0.01"
        required
        max="99999999.99"
        defaultValue={value == null ? '' : value / 100}
      />
    </label>
  )
}

type Props = { data: Housing; page: number; initial: number; refresh: () => Promise<void> }
export function FinancialOverview({ data, go }: { data: Housing; go: (page: number) => void }) {
  const [value, setValue] = useState<Finance>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    request('finance')
      .then((result) => {
        if (active) {
          setValue(result)
          setFailed(false)
        }
      })
      .catch(() => {
        if (active) setFailed(true)
      })
    return () => {
      active = false
    }
  }, [data])
  if (failed) return <p role="alert">Financial totals unavailable. Refresh to retry.</p>
  if (!value) return <p>Loading totals…</p>
  const due = value.balances.reduce((s, b) => s + Math.max(0, b.current), 0)
  const credits = value.balances.reduce((s, b) => s + Math.max(0, -b.current), 0)
  const pending = value.balances.filter((b) => b.checkout_on && !b.completed_at).length
  const previews = value.previews.filter((p) => !p.cancelled_at && !p.approved_at).length
  return (
    <section className="totals">
      <div className="row">
        <h2>Account balances</h2>
        <button className="link" onClick={() => go(5)}>
          Open billing →
        </button>
      </div>
      <div className="metrics">
        <button onClick={() => go(5)}>
          <small>Outstanding</small>
          {money(due)}
        </button>
        <button onClick={() => go(5)}>
          <small>Resident credits</small>
          {money(credits)}
        </button>
        <button onClick={() => go(5)}>
          <small>Open settlements</small>
          {pending}
        </button>
        <button onClick={() => go(7)}>
          <small>Pending reviews</small>
          {previews}
        </button>
      </div>
    </section>
  )
}

export default function Billing({ data, page, initial, refresh }: Props) {
  const [finance, setFinance] = useState<Finance>()
  const [id, setId] = useState(initial || data.residents[0]?.id)
  const [statement, setStatement] = useState<StatementData>()
  const [kind, setKind] = useState('PAYMENT')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [access, setAccess] = useState('')
  const { buildingName } = inventory(data)
  const room = (n: number) => {
    const r = data.rooms.find((x) => x.id === n)!
    return buildingName(r.building_id) + ' · ' + r.label
  }
  useEffect(() => {
    let live = true
    setStatement(undefined)
    setAccess('')
    Promise.all([request('finance'), id && page === 5 ? request('finance/' + id) : null])
      .then(([f, s]) => {
        if (live) {
          setFinance(f)
          setStatement(s)
        }
      })
      .catch((e) => {
        if (live) setError(e.message)
      })
    return () => {
      live = false
    }
  }, [id, data, page])
  async function send(path: string, body?: object, method = 'POST') {
    if (busy) return
    setBusy(true)
    setError('')
    setNotice('')
    setAccess('')
    try {
      const result = await request(path, method, body)
      if (result?.key) setAccess(result.key)
      else {
        setNotice(path === 'reconciliations' ? 'Preview ready for review.' : 'Saved.')
        await refresh()
      }
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  function submit(event: FormEvent<HTMLFormElement>, action: string) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const values = Object.fromEntries(form)
    void send('finance', {
      ...values,
      key: crypto.randomUUID(),
      kind: action,
      resident: id,
      room: Number(values.room) || null,
      amount: amount(form),
      confirmed: form.has('confirmed'),
    })
  }
  const summary = finance?.balances.find((b) => b.id === id)
  const closed = !!summary?.completed_at
  const external = kind === 'PAYMENT' || kind === 'REFUND'
  if (!finance) return <p>{error || 'Loading accounts…'}</p>
  return (
    <fieldset className="finance" disabled={busy}>
      {error && (
        <p className="notice" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="notice" role="status">
          {notice}
        </p>
      )}
      {page === 4 && (
        <section>
          <h2>Late rent penalty</h2>
          <p>Rent is due by the end of day seven. A new rate takes effect tomorrow.</p>
          <form className="inline" onSubmit={(e) => submit(e, 'POLICY')}>
            <Price value={finance.penalty} zero title="Daily fee per overdue cycle (₹)" />
            <button>Save rate</button>
          </form>
        </section>
      )}
      {page === 5 && (
        <>
          <div className="row tools">
            <select
              aria-label="Resident account"
              value={id}
              onChange={(e) => {
                setId(Number(e.target.value))
                setKind('PAYMENT')
                setNotice('')
                setError('')
              }}
            >
              {data.residents.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.full_name} · #{p.id}
                </option>
              ))}
            </select>
            <button onClick={() => send('finance', { key: crypto.randomUUID(), kind: 'RUN' })}>
              Run billing
            </button>
          </div>
          {!id && <section>Add a resident to open a ledger.</section>}
          {statement && (
            <div key={id + '-' + statement.lines.length}>
              <BillSummary value={statement} today={data.today} />
              <details className="access">
                <summary>Resident access</summary>
                <p>
                  Generating a new key replaces the existing one. Share it privately with this
                  resident. They can only read their own account.
                </p>
                <div className="buttons">
                  <button onClick={() => send('residents/' + id + '/access')}>Generate key</button>
                  <button onClick={() => send('residents/' + id + '/access', undefined, 'DELETE')}>
                    Revoke access
                  </button>
                </div>
                {access && (
                  <label>
                    Copy this key now
                    <input readOnly value={access} onFocus={(e) => e.target.select()} />
                  </label>
                )}
              </details>
              {!closed && (
                <section>
                  <h2>Record transaction</h2>
                  <form key={kind} onSubmit={(e) => submit(e, kind)}>
                    <div className="formgrid">
                      <label>
                        Transaction
                        <select value={kind} onChange={(e) => setKind(e.target.value)}>
                          {[
                            'PAYMENT',
                            'CREDIT',
                            ...(summary?.checkout_on ? ['DEPOSIT_DEDUCTION', 'REFUND'] : []),
                          ].map((k) => (
                            <option value={k} key={k}>
                              {label(k)}
                            </option>
                          ))}
                        </select>
                      </label>
                      <Price />
                      <label>
                        {kind === 'PAYMENT' ? 'Actual payment date' : 'Date'}
                        <input
                          name="date"
                          type="date"
                          max={data.today}
                          required
                          defaultValue={data.today}
                        />
                      </label>
                      {kind === 'PAYMENT' && (
                        <label>
                          Apply to
                          <select name="account">
                            <option value="OPERATING">Rent & charges</option>
                            <option value="DEPOSIT">Security deposit</option>
                          </select>
                        </label>
                      )}
                      {external ? (
                        <>
                          <label>
                            Method
                            <select name="method">
                              <option>UPI</option>
                              <option>Cash</option>
                              <option>Bank transfer</option>
                              <option>Card</option>
                            </select>
                          </label>
                          <label>
                            External reference
                            <input name="reference" required />
                          </label>
                        </>
                      ) : (
                        <label>
                          Reason
                          <input name="note" required />
                        </label>
                      )}
                    </div>
                    {kind === 'PAYMENT' && (
                      <small className="hint">
                        Use the day you received the money. Late fees are recalculated
                        automatically.
                      </small>
                    )}
                    <p>This records a ledger entry. StayBill does not move money.</p>
                    <button className="primary">Record {label(kind).toLowerCase()}</button>
                  </form>
                </section>
              )}
              {summary?.checkout_on && !closed && (
                <section>
                  <h2>Final settlement</h2>
                  <p>
                    {balanceText(statement.balance)} · The deposit requirement has been released.
                    Resolve the full balance including carried amounts.
                  </p>
                  <form onSubmit={(e) => submit(e, 'COMPLETE')}>
                    <label className="check">
                      <input name="confirmed" type="checkbox" required />
                      All bills, deductions and external transfers have been recorded.
                    </label>
                    <button disabled={statement.balance !== 0}>Complete settlement</button>
                  </form>
                </section>
              )}
              <LedgerLines value={statement} />
            </div>
          )}
          <section>
            <h2>All accounts</h2>
            {finance.balances.map((b) => (
              <button
                className="quick"
                key={b.id}
                onClick={() => {
                  setId(b.id)
                  setKind('PAYMENT')
                  window.scrollTo(0, 0)
                }}
              >
                {data.residents.find((p) => p.id === b.id)?.full_name} · #{b.id} ·{' '}
                {balanceText(b.current)}{' '}
                {b.checkout_on && (b.completed_at ? ' · Completed' : ' · Checkout pending')}
              </button>
            ))}
          </section>
        </>
      )}
      {page === 6 && (
        <>
          <section>
            <h2>Record room bill</h2>
            <p>
              Each occupied day gets an equal share. Residents present that day split it equally.
            </p>
            {data.rooms.length ? (
              <form key={finance.bills.length} onSubmit={(e) => submit(e, 'ELECTRICITY')}>
                <div className="formgrid">
                  <label>
                    Room
                    <select name="room">
                      {data.rooms.map((r) => (
                        <option key={r.id} value={r.id}>
                          {room(r.id)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <Price />
                  <label>
                    Start
                    <input name="date" type="date" required max={data.today} />
                  </label>
                  <label>
                    End (exclusive)
                    <input name="end" type="date" required />
                  </label>
                </div>
                <button className="primary">Record bill</button>
              </form>
            ) : (
              <p>Add a room first.</p>
            )}
          </section>
          <section>
            <h2>Room bills</h2>
            {!finance.bills.length && <p>No bills yet.</p>}
            {finance.bills.map((b) => (
              <div className="row bed" key={b.id}>
                <span>
                  #{b.id} · {room(b.room_id)}
                  <small>
                    {date(b.starts_on)} – {date(b.ends_on)} (exclusive)
                  </small>
                </span>
                <strong>{money(b.amount_paise)}</strong>
              </div>
            ))}
          </section>
        </>
      )}
      {page === 7 && (
        <Reviews
          initial={initial}
          data={data}
          bills={finance.bills}
          previews={finance.previews}
          revision={finance.revision}
          send={send}
        />
      )}
    </fieldset>
  )
}
