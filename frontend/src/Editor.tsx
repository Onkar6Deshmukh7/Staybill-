import { useEffect, useRef, useState, type FormEvent } from 'react'
import { CheckInPayments, readPayments } from './CheckInPayments'
import { X } from 'lucide-react'
import {
  ordinal,
  billingDay,
  date,
  inventory,
  money,
  request,
  types,
  type Housing,
  type Editor,
} from './model'

type Props = { data: Housing; edit: Editor; close: () => void; saved: () => void }

export default function EditDialog({ data, edit, close, saved }: Props) {
  const { type, id } = edit
  const { buildings, beds, location, current, bedRoom, buildingName } = inventory(data)
  const building = data.buildings.find((b) => b.id === id)
  const room = data.rooms.find((r) => r.id === id)
  const resident = data.residents.find((r) => r.id === id)
  const stay =
    type === 'transfer' || type === 'checkout'
      ? current.find((s) => s.resident_id === id)
      : undefined
  const [exclusive, setExclusive] = useState(stay?.exclusive ?? false)
  const [selected, setSelected] = useState<number>()
  const [capacity, setCapacity] = useState(room?.capacity ?? 1)
  const adding = type === 'resident' && !id
  const [assign, setAssign] = useState(adding && beds.length > 0)
  const [effective, setEffective] = useState(type === 'checkout' ? data.today : '')
  const [day, setDay] = useState('')
  const [custom, setCustom] = useState('')
  const [keep, setKeep] = useState(true)
  const [query, setQuery] = useState('')
  const invalidDate = !!stay && !!effective && effective <= stay.starts_on
  const chosenDay = day || (assign && effective ? String(Number(effective.slice(-2))) : '')
  function resetBed() {
    setSelected(undefined)
    setCustom('')
    setKeep(true)
    setError('')
  }
  const otherStays = data.stays.filter(
    (s) => s.id !== stay?.id && (!s.ends_on || s.ends_on > (effective || data.today)),
  )
  const choices = beds.filter((b) => {
    if (query && !location(b.id).toLowerCase().includes(query.trim().toLowerCase())) return false
    if (stay?.bed_id === b.id && stay.exclusive === exclusive) return false
    const target = bedRoom(b.id)
    if (exclusive && target.capacity === 1) return false
    return !otherStays.some(
      (s) =>
        s.bed_id === b.id || ((exclusive || s.exclusive) && bedRoom(s.bed_id).id === b.room_id),
    )
  })
  const available = exclusive
    ? choices.filter((b, i) => choices.findIndex((x) => x.room_id === b.room_id) === i)
    : choices
  const bed =
    selected != null
      ? available.find((b) => b.id === selected)?.id
      : (available.find(
          (b) => stay && b.room_id === bedRoom(stay.bed_id).id && stay.exclusive !== exclusive,
        )?.id ?? (available.length === 1 ? available[0]?.id : undefined))
  const rate = bed && (exclusive ? bedRoom(bed).exclusive_rent_paise : bedRoom(bed).rent)
  const agreed = custom ? Math.round(Number(custom) * 100) : rate
  const deposit =
    agreed == null ? null : Math.round((agreed * Math.round(data.deposit * 100)) / 10000)
  const reduction =
    type === 'transfer' && stay && deposit != null
      ? Math.max(0, stay.required_deposit_paise - deposit)
      : 0
  const funded = Math.max(0, Math.min(reduction, (resident?.deposit_paid ?? 0) - (deposit ?? 0)))
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    dialog.current?.showModal()
  }, [])
  const moving = assign || type === 'transfer' || type === 'check-in' || type === 'checkout'
  const title = {
    'check-in': 'Check in',
    transfer: 'Change room or sharing',
    checkout: 'Check out',
    policy: 'Deposit policy',
    building: id ? 'Edit building' : 'Add building',
    room: id ? 'Edit room' : 'Add room',
    resident: id ? 'Edit resident' : 'Add resident',
  }[type]
  const canSubmit = !moving || type === 'checkout' || !!bed
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || (moving && invalidDate)) return
    setError('')
    const form = new FormData(event.currentTarget)
    const payments = readPayments(form)
    const archived = form.has('archived')
    const name = form.get('name')
    const amount = (key: string) => (form.get(key) ? Math.round(Number(form.get(key)) * 100) : null)
    const method = id ? 'PUT' : 'POST'
    const suffix = id ? '/' + id : ''
    setBusy(true)
    try {
      switch (type) {
        case 'building':
          await request('buildings' + suffix, method, {
            name,
            archived,
            single: amount('Single'),
            doubleRent: amount('Double'),
            triple: amount('Triple'),
          })
          break
        case 'room':
          await request('rooms' + suffix, method, {
            label: name,
            archived,
            building: room?.building_id ?? Number(form.get('building')),
            capacity: room?.capacity ?? Number(form.get('capacity')),
            rent: amount('rent'),
            exclusiveRent: amount('exclusiveRent'),
          })
          break
        case 'resident':
          await request('residents' + suffix, method, {
            name,
            archived,
            anchor: resident?.billing_anchor,
            billingDay: adding ? Number(chosenDay) : undefined,
            checkIn: assign
              ? { bed, date: effective, exclusive, payments, rent: amount('rent') }
              : undefined,
          })
          break
        case 'policy':
          await request('policy', 'PUT', { deposit: Number(form.get('deposit')) })
          break
        default:
          await request('residents/' + id + '/' + type, 'POST', {
            occupancy: stay?.id,
            payments,
            keepDeposit: reduction > 0 && keep,
            date: form.get('date'),
            bed: type === 'checkout' ? null : bed,
            exclusive,
            rent: amount('rent'),
          })
      }
      saved()
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
  const rent = (value?: number | null, required = false) => (
    <label key={moving ? String(exclusive) + bed : 'room'}>
      {required ? 'Agreed monthly rent (₹)' : 'Custom monthly rent (₹, optional)'}
      <input
        required={required}
        name="rent"
        onChange={(e) => setCustom(e.target.value)}
        type="number"
        min="0"
        step="0.01"
        max="99999999.99"
        {...(moving ? { value: custom } : { defaultValue: value == null ? '' : value / 100 })}
        placeholder={required ? 'Enter monthly rent' : 'Use default rent'}
      />
    </label>
  )
  const archive = (checked?: boolean) =>
    id && (
      <label className="check">
        <input name="archived" type="checkbox" defaultChecked={checked} /> Archived
      </label>
    )
  return (
    <dialog
      className={moving || adding ? 'stay-editor' : ''}
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) close()
      }}
      aria-labelledby="title"
    >
      <form onSubmit={submit}>
        <div className="row">
          <h2 id="title">{title}</h2>
          <button type="button" className="icon" aria-label="Close" disabled={busy} onClick={close}>
            <X />
          </button>
        </div>
        {type === 'building' && (
          <>
            <label>
              Building name
              <input
                name="name"
                required
                maxLength={100}
                defaultValue={building?.name}
                placeholder="e.g. Maple House"
              />
            </label>
            <p>Default monthly rent per resident (₹)</p>
            <div className="rates">
              {types.map((t, i) => {
                const rate = data.rates.find((r) => r.building_id === id && r.capacity === i + 1)
                return (
                  <label key={t}>
                    {t}
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      max="99999999.99"
                      name={t}
                      required
                      defaultValue={rate && rate.default_rent_paise / 100}
                    />
                  </label>
                )
              })}
            </div>
            {archive(building?.archived)}
          </>
        )}
        {type === 'room' && (
          <>
            <label>
              Building
              <select
                name="building"
                defaultValue={room?.building_id ?? edit.building}
                disabled={!!id}
              >
                {buildings.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Room number or name
              <input name="name" required maxLength={100} defaultValue={room?.label} />
            </label>
            <label>
              Physical capacity
              <select
                name="roomSize"
                disabled={!!id}
                value={Math.min(capacity, 4)}
                onChange={(e) => setCapacity(Number(e.target.value))}
              >
                {types.map((t, i) => (
                  <option key={t} value={i + 1}>
                    {t}
                  </option>
                ))}
                <option value={4}>Custom (4 or more beds)</option>
              </select>
            </label>
            {capacity >= 4 ? (
              <label>
                Bed count
                <input
                  name="capacity"
                  type="number"
                  min="4"
                  max="32767"
                  required
                  disabled={!!id}
                  defaultValue={capacity}
                />
              </label>
            ) : (
              <input type="hidden" name="capacity" value={capacity} />
            )}
            {rent(room?.rent_override_paise, capacity > 3)}
            {capacity > 1 && (
              <label>
                Exclusive monthly rent for the whole room (₹)
                <input
                  type="number"
                  name="exclusiveRent"
                  min="0"
                  step="0.01"
                  max="99999999.99"
                  defaultValue={
                    room?.exclusive_rent_paise == null ? '' : room.exclusive_rent_paise / 100
                  }
                  placeholder="Or enter rent at check-in"
                />
              </label>
            )}
            {archive(room?.archived)}
          </>
        )}
        {type === 'resident' && (
          <>
            <label>
              Full name
              <input name="name" required maxLength={100} defaultValue={resident?.full_name} />
            </label>
            {adding && (
              <label className="check assign">
                <input
                  type="checkbox"
                  checked={assign}
                  onChange={(e) => {
                    setAssign(e.target.checked)
                    resetBed()
                  }}
                />{' '}
                Check in now and assign a room
              </label>
            )}
            {adding && !assign && (
              <p>
                Registration alone does not start rent. Use Check in later to choose the move-in
                date.
              </p>
            )}
            {resident && <p>Billed on the {billingDay(resident.billing_anchor)} of each month.</p>}
            {archive(resident?.archived)}
          </>
        )}
        {type === 'policy' && (
          <>
            <label>
              Security deposit (% of monthly rent)
              <input
                type="number"
                min="0"
                max="100"
                step="0.01"
                name="deposit"
                required
                defaultValue={data.deposit}
              />
            </label>
            <p>Applies to new check-ins and transfers. Existing stays keep their agreed terms.</p>
          </>
        )}
        {moving && resident && (
          <div className="stay-info">
            <strong>{resident.full_name}</strong>
            {stay && (
              <div>
                {location(stay.bed_id)} {stay.exclusive && '· Exclusive'} · Since{' '}
                {date(stay.starts_on)}
              </div>
            )}
            <div>Monthly billing day · {billingDay(resident.billing_anchor)}</div>
          </div>
        )}
        {(moving || adding) && (
          <div className={assign ? 'formgrid' : ''}>
            {moving && (
              <label>
                {type === 'transfer'
                  ? 'Move date'
                  : type === 'checkout'
                    ? 'Check-out date'
                    : 'Check-in date'}
                <input
                  type="date"
                  required
                  name="date"
                  value={effective}
                  onChange={(e) => {
                    setEffective(e.target.value)
                  }}
                  min="2000-01-01"
                  max={data.today}
                />
              </label>
            )}
            {adding && (
              <label>
                Monthly billing day
                <select required value={chosenDay} onChange={(e) => setDay(e.target.value)}>
                  <option value="">Choose day</option>
                  {Array.from({ length: 31 }, (_, i) => (
                    <option key={i} value={i + 1}>
                      {ordinal(i + 1)}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        )}
        {adding && (
          <small className="hint">
            {assign && 'Rent starts at check-in. Billing defaults to that day. '}Shorter months use
            the last day when needed.
          </small>
        )}
        {moving && (
          <>
            {invalidDate ? (
              <p role="alert">
                Choose a date after {date(stay!.starts_on)}. If this start date is wrong, use
                Correct stay on the resident card.
              </p>
            ) : type === 'transfer' ? (
              <small className="hint">
                The new rent starts on this date. We split this month’s rent by days and carry the
                difference to the next bill.
              </small>
            ) : (
              type === 'check-in' && (
                <small className="hint">
                  Enter the actual move-in date. Rent starts on this date.
                </small>
              )
            )}
            <div className={data.rooms.length > 8 ? 'formgrid' : ''}>
              {type !== 'checkout' && (
                <label>
                  Room use
                  <select
                    name="mode"
                    value={exclusive ? 'exclusive' : 'shared'}
                    onChange={(e) => {
                      setExclusive(e.target.value === 'exclusive')
                      resetBed()
                    }}
                  >
                    <option value="shared">One bed</option>
                    <option value="exclusive">Whole room for one person</option>
                  </select>
                </label>
              )}
              {type !== 'checkout' && data.rooms.length > 8 && (
                <label>
                  Find a room
                  <input
                    type="search"
                    placeholder="Tower or room number"
                    value={query}
                    onChange={(e) => {
                      setQuery(e.target.value)
                      resetBed()
                    }}
                  />
                </label>
              )}
            </div>
            {type !== 'checkout' &&
              (available.length ? (
                <>
                  <label>
                    {exclusive ? 'Available room' : 'Available bed'}
                    <select
                      name="bed"
                      required
                      value={bed ?? ''}
                      onChange={(e) => {
                        setSelected(Number(e.target.value))
                        setCustom('')
                        setKeep(true)
                      }}
                    >
                      <option disabled value="">
                        Choose {exclusive ? 'a room' : 'a bed'}
                      </option>
                      {available.map((b) => (
                        <option key={b.id} value={b.id}>
                          {exclusive
                            ? buildingName(bedRoom(b.id).building_id) +
                              ' · ' +
                              bedRoom(b.id).label +
                              ' · ' +
                              bedRoom(b.id).capacity +
                              ' beds'
                            : location(b.id)}
                        </option>
                      ))}
                    </select>
                  </label>
                  {bed && (
                    <>
                      <small className="hint">
                        {exclusive && 'All beds reserved. '}
                        {rate == null
                          ? 'Enter the whole-room rate'
                          : 'Default rent ' + money(rate)}{' '}
                        · Deposit {data.deposit}% of agreed rent
                      </small>
                      {rent(null, rate == null)}
                    </>
                  )}
                </>
              ) : (
                <p>
                  {query
                    ? 'No available match. Try another room or clear the search.'
                    : exclusive
                      ? 'No vacant multi-bed room for this date. Check out or transfer other residents first.'
                      : 'No beds available for this date.'}
                </p>
              ))}
            {bed && type !== 'checkout' && deposit !== null && (
              <div className="stay-info">
                <div className="money-row">
                  <span>Monthly rent</span>
                  <b>{money(agreed!)}</b>
                </div>
                {reduction > 0 && stay ? (
                  <>
                    <label>
                      Security deposit after the move
                      <select
                        value={keep ? 'keep' : 'apply'}
                        onChange={(e) => setKeep(e.target.value === 'keep')}
                      >
                        <option value="keep">
                          Keep {money(stay.required_deposit_paise)} until checkout
                        </option>
                        <option value="apply">Apply surplus · keep {money(deposit)}</option>
                      </select>
                    </label>
                    <small className="hint">
                      {keep
                        ? 'No change to the deposit. Only rent is adjusted. Choose Apply surplus to reduce the next bill.'
                        : 'Next bill · ' +
                          money(funded) +
                          ' deposit credit.' +
                          (funded < reduction ? ' The rest reduces the unpaid deposit.' : '')}
                    </small>
                  </>
                ) : (
                  <div className="money-row">
                    <span>{stay ? 'Additional deposit' : 'One-time deposit'}</span>
                    <b>{money(deposit - (stay?.required_deposit_paise ?? 0))}</b>
                  </div>
                )}
              </div>
            )}
            {data.checkInPayments &&
              (assign || type === 'check-in') &&
              bed &&
              effective &&
              effective >= '2000-01-01' &&
              effective <= data.today &&
              agreed != null &&
              deposit != null && (
                <CheckInPayments
                  key={[bed, effective, chosenDay, agreed, deposit].join('/')}
                  start={effective}
                  today={data.today}
                  monthly={agreed}
                  deposit={deposit}
                  day={Number(resident?.billing_anchor.slice(-2) || chosenDay)}
                />
              )}
            {type === 'checkout' && (
              <p>
                Checkout releases the bed and opens a settlement in Billing. Review final bills and
                record any external payment or refund there.
              </p>
            )}
          </>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="actions">
          <button type="button" disabled={busy} onClick={close}>
            Cancel
          </button>
          <button className="primary" disabled={!canSubmit || busy || (moving && invalidDate)}>
            {busy
              ? 'Saving…'
              : assign
                ? 'Save and check in'
                : type === 'transfer'
                  ? 'Confirm move'
                  : moving
                    ? title
                    : 'Save'}
          </button>
        </div>
      </form>
    </dialog>
  )
}
