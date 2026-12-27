import { useEffect, useRef, useState, type FormEvent } from 'react'
import { X } from 'lucide-react'
import { date, inventory, money, request, types, type Housing, type Editor } from './model'

type Props = { data: Housing; edit: Editor; close: () => void; saved: () => void }

export default function EditDialog({ data, edit, close, saved }: Props) {
  const { type, id } = edit
  const { buildings, beds, location, current, bedRoom, buildingName } = inventory(data)
  const building = data.buildings.find((b) => b.id === id)
  const room = data.rooms.find((r) => r.id === id)
  const resident = data.residents.find((r) => r.id === id)
  const stay = current.find((s) => s.resident_id === id)
  const [exclusive, setExclusive] = useState(stay?.exclusive ?? false)
  const [selected, setSelected] = useState<number>()
  const [capacity, setCapacity] = useState(room?.capacity ?? 1)
  const [effective, setEffective] = useState(data.today)
  const otherStays = data.stays.filter(
    (s) => s.id !== stay?.id && (!s.ends_on || s.ends_on > effective),
  )
  const choices = beds.filter((b) => {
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
    available.find((b) => b.id === selected)?.id ??
    available.find(
      (b) => stay && b.room_id === bedRoom(stay.bed_id).id && stay.exclusive !== exclusive,
    )?.id ??
    available[0]?.id
  const rate = bed && (exclusive ? bedRoom(bed).exclusive_rent_paise : bedRoom(bed).rent)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    dialog.current?.showModal()
  }, [])
  const moving = type === 'transfer' || type === 'check-in' || type === 'checkout'
  const title = {
    'check-in': 'Check in',
    transfer: 'Transfer',
    checkout: 'Check out',
    policy: 'Deposit policy',
    building: id ? 'Edit building' : 'Add building',
    room: id ? 'Edit room' : 'Add room',
    resident: id ? 'Edit resident' : 'Add resident',
  }[type]
  const canSubmit = !moving || type === 'checkout' || !!bed
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const form = new FormData(event.currentTarget)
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
            anchor: resident?.billing_anchor ?? form.get('anchor'),
          })
          break
        case 'policy':
          await request('policy', 'PUT', { deposit: Number(form.get('deposit')) })
          break
        default:
          await request('residents/' + id + '/' + type, 'POST', {
            occupancy: stay?.id,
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
      {required ? 'Agreed monthly rent (₹)' : 'Monthly rent override (₹)'}
      <input
        required={required}
        name="rent"
        type="number"
        min="0"
        step="0.01"
        max="99999999.99"
        defaultValue={value == null ? '' : value / 100}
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
            <label>
              Original billing date
              <input
                type="date"
                name="anchor"
                required
                disabled={!!id}
                defaultValue={resident?.billing_anchor ?? data.today}
              />
            </label>
            <p>This date stays fixed across transfers.</p>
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
        {moving && (
          <>
            <strong>{resident?.full_name}</strong>
            {stay && (
              <p>
                {location(stay.bed_id)} {stay.exclusive && '· Exclusive'} · Since{' '}
                {date(stay.starts_on)}
              </p>
            )}
            <label>
              Effective date
              <input
                type="date"
                required
                name="date"
                value={effective}
                onChange={(e) => setEffective(e.target.value)}
                max={data.today}
              />
            </label>
            {type !== 'checkout' && (
              <label>
                Occupancy
                <select
                  name="mode"
                  value={exclusive ? 'exclusive' : 'shared'}
                  onChange={(e) => {
                    setExclusive(e.target.value === 'exclusive')
                    setSelected(undefined)
                  }}
                >
                  <option value="shared">One bed (single or shared room)</option>
                  <option value="exclusive">Exclusive · whole multi-bed room</option>
                </select>
              </label>
            )}
            {type !== 'checkout' &&
              (bed ? (
                <>
                  <label>
                    {exclusive ? 'Available room' : 'Available bed'}
                    <select
                      name="bed"
                      value={bed}
                      onChange={(e) => setSelected(Number(e.target.value))}
                    >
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
                  <p>
                    {exclusive && 'All beds reserved. '}
                    {rate == null ? 'Enter the whole-room rate' : 'Default rent ' + money(rate)} ·
                    Deposit {data.deposit}% of agreed rent
                  </p>
                  {rent(null, rate == null)}
                </>
              ) : (
                <p>
                  {exclusive
                    ? 'No vacant multi-bed room for this date. Check out or transfer other residents first.'
                    : 'No beds available for this date.'}
                </p>
              ))}
            {stay && (
              <p>
                Choose a date after the stay began. To change occupancy in place, select the same
                room.
              </p>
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
          {canSubmit && (
            <button className="primary" disabled={busy}>
              {busy ? 'Saving…' : moving ? title : 'Save'}
            </button>
          )}
        </div>
      </form>
    </dialog>
  )
}
