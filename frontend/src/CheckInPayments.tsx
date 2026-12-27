import { useState } from 'react'
import { date, money } from './model'

type Props = { start: string; today: string; monthly: number; deposit: number; day: number }

export function readPayments(form: FormData) {
  const mode = form.get('collection')
  if (!mode || mode === 'unpaid') return undefined
  const values = (name: string) => form.getAll(name)
  return {
    paidOnSchedule: mode === 'full',
    confirmed: form.has('confirmPaid'),
    asOf: form.get('asOf'),
    expectedRent: Number(form.get('monthly')),
    expectedDeposit: Number(form.get('expectedDeposit')),
    expectedTotal: Number(form.get('expectedTotal')),
    receipts: values('received').map((value, i) => ({
      account: values('account')[i],
      date: values('paidDate')[i],
      amount: Math.round(Number(value) * 100),
      method: values('method')[i],
      reference: values('reference')[i],
    })),
  }
}

function schedule({ start, today, day, monthly }: Props) {
  // Anchor each boundary independently so a short February cannot shift March.
  const d = new Date(start)
  const boundary = (offset: number) => {
    const month = d.getUTCMonth() + offset
    const last = new Date(Date.UTC(d.getUTCFullYear(), month + 1, 0)).getUTCDate()
    return new Date(Date.UTC(d.getUTCFullYear(), month, Math.min(day, last)))
      .toISOString()
      .slice(0, 10)
  }
  const rows = []
  for (let i = boundary(0) > start ? -1 : 0; boundary(i) <= today; i++) {
    const from = boundary(i),
      to = boundary(i + 1),
      paid = from < start ? start : from
    const days = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 86400000
    rows.push({ paid, amount: Math.round((monthly * days(paid, to)) / days(from, to)) })
  }
  return rows
}

export function CheckInPayments(props: Props) {
  const { start, today, monthly, deposit } = props
  const [mode, setMode] = useState('')
  const [rows, setRows] = useState([0])
  const [revision, setRevision] = useState(0)
  const charges = schedule(props)
  const total = charges.reduce((sum, c) => sum + c.amount, deposit)
  if (!total) return null
  return (
    <section className="stay-info">
      <strong>{start < today ? 'Backdated check-in' : 'Payment at check-in'}</strong>
      <small className="hint">
        Rent and deposit through today. Electricity is billed separately.
      </small>
      <div className="opening-lines">
        {charges.map((c) => (
          <div className="money-row" key={c.paid}>
            <span>{date(c.paid)} · Rent</span>
            <b>{money(c.amount)}</b>
          </div>
        ))}
        <div className="money-row">
          <span>One-time deposit</span>
          <b>{money(deposit)}</b>
        </div>
      </div>
      <div className="money-row">
        <strong>Total before late fees</strong>
        <strong>{money(total)}</strong>
      </div>
      <label>
        What has been collected?
        <select name="collection" required value={mode} onChange={(e) => setMode(e.target.value)}>
          <option value="" disabled>
            Choose payment status
          </option>
          <option value="full">Fully paid on the dates shown</option>
          <option value="manual">Enter payments or different dates</option>
          <option value="unpaid">No payment collected</option>
        </select>
      </label>
      <input type="hidden" name="monthly" value={monthly} />
      <input type="hidden" name="expectedDeposit" value={deposit} />
      <input type="hidden" name="expectedTotal" value={total} />
      <input type="hidden" name="asOf" value={today} />
      {mode === 'full' && (
        <small className="hint">
          Records each rent payment on its listed date and the deposit at check-in. These are
          opening records. No money is transferred.
        </small>
      )}
      {mode === 'unpaid' && (
        <small className="hint">Outstanding rent can incur late fees from day eight.</small>
      )}
      {mode === 'manual' && (
        <div onChange={() => setRevision((x) => x + 1)}>
          <small className="hint">
            Use the date you received each payment. Late fees apply only when rent was overdue. Use
            a unique receipt number for each entry.
          </small>
          {rows.map((id, i) => (
            <fieldset key={id}>
              <legend>Payment {i + 1}</legend>
              <div className="formgrid">
                <label>
                  Apply to
                  <select name="account">
                    <option value="OPERATING">Rent</option>
                    <option value="DEPOSIT">Deposit</option>
                  </select>
                </label>
                <label>
                  Amount (₹)
                  <input
                    type="number"
                    name="received"
                    min="0.01"
                    step="0.01"
                    max="99999999.99"
                    required
                  />
                </label>
                <label>
                  Actual payment date
                  <input name="paidDate" type="date" min="2000-01-01" max={today} required />
                </label>
                <label>
                  Method
                  <select name="method" required defaultValue="">
                    <option value="" disabled>
                      Choose method
                    </option>
                    <option>UPI</option>
                    <option>Cash</option>
                    <option>Bank transfer</option>
                    <option>Card</option>
                  </select>
                </label>
              </div>
              <label>
                Receipt or transaction reference
                <input name="reference" required />
              </label>
              {rows.length > 1 && (
                <button type="button" onClick={() => setRows(rows.filter((n) => n !== id))}>
                  Remove payment
                </button>
              )}
            </fieldset>
          ))}
          <button type="button" onClick={() => setRows([...rows, rows[rows.length - 1] + 1])}>
            Add another payment
          </button>
        </div>
      )}
      {(mode === 'manual' || mode === 'full') && (
        <label className="check" key={mode + revision + rows.join('-')}>
          <input name="confirmPaid" type="checkbox" required />I confirm receipt of{' '}
          {mode === 'full' ? money(total) : 'the payments entered'} on the dates shown.
        </label>
      )}
    </section>
  )
}
