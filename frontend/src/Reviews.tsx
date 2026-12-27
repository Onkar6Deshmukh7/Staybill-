import { useState, type FormEvent } from 'react'
import { inventory, date, money, type Housing } from './model'
import { Price, amount, type Bill, type Preview } from './Billing'
import { label } from './Statement'

type Change = {
  key: string
  resident: number
  kind: string
  start: string
  before: number
  after: number
  effective: string
  original: number
}
type Props = {
  initial: number
  data: Housing
  bills: Bill[]
  previews: Preview[]
  revision: number
  send: (path: string, body?: object) => Promise<void>
}

export default function Reviews({ initial, data, bills, previews, revision, send }: Props) {
  const { location, buildingName } = inventory(data)
  const person = (id: number) => data.residents.find((p) => p.id === id)?.full_name + ' #' + id
  const [type, setType] = useState('STAY')
  const [selected, setSelected] = useState(initial)
  const stay =
    type === 'STAY' ? (data.stays.find((s) => s.id === selected) ?? data.stays[0]) : undefined
  const bill = type === 'BILL' ? (bills.find((b) => b.id === selected) ?? bills[0]) : undefined
  const record = stay ?? bill
  const previous =
    stay &&
    data.stays.find((s) => s.resident_id === stay.resident_id && s.ends_on === stay.starts_on)
  const standardDeposit = stay
    ? Math.round((stay.monthly_rent_paise * Math.round(data.deposit * 100)) / 10000)
    : 0
  function setDeposit(button: HTMLButtonElement, paise: number) {
    const field = button.form?.elements.namedItem('deposit')
    if (field instanceof HTMLInputElement) field.value = String(paise / 100)
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    void send('reconciliations', {
      key: crypto.randomUUID(),
      type,
      id: record?.id,
      reason: form.get('reason'),
      start: form.get('start'),
      end: form.get('end'),
      amount: amount(form),
      deposit: stay ? amount(form, 'deposit') : null,
      bed: stay ? Number(form.get('bed')) : null,
      exclusive: stay ? form.get('mode') === 'exclusive' : null,
    })
  }
  return (
    <>
      <section>
        <h2>Correct a record</h2>
        <label>
          Source
          <select
            value={type}
            onChange={(e) => {
              setSelected(0)
              setType(e.target.value)
            }}
          >
            <option value="STAY">Stay or transfer</option>
            <option value="BILL">Electricity bill</option>
          </select>
        </label>
        {!record ? (
          <p>No records available.</p>
        ) : (
          <>
            <label>
              Record
              <select value={record.id} onChange={(e) => setSelected(Number(e.target.value))}>
                {stay
                  ? data.stays.map((s) => (
                      <option key={s.id} value={s.id}>
                        {person(s.resident_id)} · {location(s.bed_id)}{' '}
                        {s.exclusive && '· Exclusive'} · {date(s.starts_on)}
                      </option>
                    ))
                  : bills.map((b) => {
                      const r = data.rooms.find((r) => r.id === b.room_id)!
                      return (
                        <option key={b.id} value={b.id}>
                          #{b.id} · {buildingName(r.building_id)} · {r.label} · {date(b.starts_on)}
                        </option>
                      )
                    })}
              </select>
            </label>
            <form key={type + record.id} onSubmit={submit}>
              <div className="formgrid">
                <label>
                  {stay ? 'Date this stay began' : 'Start date'}
                  <input name="start" type="date" defaultValue={record.starts_on} required />
                </label>
                {record.ends_on && (
                  <label>
                    First day outside this period
                    <input name="end" type="date" defaultValue={record.ends_on} required />
                  </label>
                )}
                {stay && (
                  <label>
                    Bed
                    <select name="bed" defaultValue={stay.bed_id}>
                      {data.beds.map((b) => (
                        <option key={b.id} value={b.id}>
                          {location(b.id)}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {stay && (
                  <label>
                    Occupancy
                    <select name="mode" defaultValue={stay.exclusive ? 'exclusive' : 'shared'}>
                      <option value="shared">One bed</option>
                      <option value="exclusive">Exclusive room</option>
                    </select>
                  </label>
                )}
                <Price
                  title={stay ? 'Agreed monthly rent (₹)' : 'Total bill (₹)'}
                  value={stay?.monthly_rent_paise ?? bill?.amount_paise}
                  zero
                />
                {stay && (
                  <Price
                    name="deposit"
                    value={stay.required_deposit_paise}
                    title="Required deposit (₹)"
                    zero
                  />
                )}
              </div>
              {previous && previous.required_deposit_paise > standardDeposit && (
                <div className="stay-info">
                  <b>Deposit options for this move</b>
                  <div className="buttons">
                    <button
                      type="button"
                      onClick={(e) => setDeposit(e.currentTarget, previous.required_deposit_paise)}
                    >
                      Keep {money(previous.required_deposit_paise)}
                    </button>
                    <button
                      type="button"
                      onClick={(e) => setDeposit(e.currentTarget, standardDeposit)}
                    >
                      Apply surplus · keep {money(standardDeposit)}
                    </button>
                  </div>
                  <small>
                    Based on the saved rent and today’s {data.deposit}% policy. Review the amount
                    above before previewing.
                  </small>
                </div>
              )}
              {stay && (
                <p>
                  Correct a check-in or move date here. A move also updates the previous stay’s end
                  date. To change a deposit decision, enter the full amount to keep, not the
                  difference. Preview the bill before approving.
                </p>
              )}
              <label>
                Reason
                <input name="reason" required maxLength={300} />
              </label>
              <button className="primary">Preview changes</button>
            </form>
          </>
        )}
      </section>
      {previews.map((p) => {
        const changes: Change[] = JSON.parse(p.changes)
        const source = JSON.parse(p.correction)
        const stale = Number(p.revision) !== revision
        const status = p.approved_at
          ? 'Approved'
          : p.cancelled_at
            ? 'Cancelled'
            : stale
              ? 'Stale'
              : 'Awaiting approval'
        return (
          <section key={p.id}>
            <div className="row">
              <h2>Review #{p.id}</h2>
              <strong>{status}</strong>
            </div>
            <p>{p.reason}</p>
            <p>
              {label(source.type)} #{source.id} · {source.start} – {source.end ?? 'present'} ·{' '}
              {money(source.amount)}
              {source.bed && ' · ' + location(source.bed) + ' · Deposit ' + money(source.deposit)}
              {source.exclusive != null && (source.exclusive ? ' · Exclusive' : ' · One bed')}
            </p>
            {!changes.length && <p>No monetary difference.</p>}
            {changes.map((c) => (
              <div key={c.key} className="bed">
                <strong>
                  {person(c.resident)} · {label(c.kind)}
                </strong>
                <small>
                  {date(c.start)} · Effective {date(c.effective)}{' '}
                  {c.original && '· Original #' + c.original}
                </small>
                {money(c.before)} → {money(c.after)} · Difference {money(c.after - c.before)}
              </div>
            ))}
            {!p.approved_at && !p.cancelled_at && (
              <div className="actions">
                <button onClick={() => send('reconciliations/' + p.id + '/cancel')}>
                  Cancel preview
                </button>
                <button
                  className="primary"
                  disabled={stale}
                  onClick={() => send('reconciliations/' + p.id + '/approve')}
                >
                  Approve changes
                </button>
              </div>
            )}
          </section>
        )
      })}
    </>
  )
}
