import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { headers } from './auth.mjs'

const api = async (path, body, expected = 200) => {
  const res = await fetch('http://127.0.0.1:15180/api/' + path, {
    headers,
    method: body ? 'POST' : 'GET',
    body: JSON.stringify(body),
  })
  const text = await res.text()
  assert.equal(res.status, expected, path + ' ' + text.slice(0, 150))
  return text && JSON.parse(text)
}
const today = (await api('housing')).today
const ago = (n) => new Date(Date.parse(today) - n * 86400000).toISOString().slice(0, 10)
const building = await api('buildings', {
  name: randomUUID(),
  single: 900000,
  doubleRent: 600000,
  triple: 500000,
})
const create = (capacity, exclusiveRent) =>
  api('rooms', {
    building,
    label: String(capacity),
    capacity,
    exclusiveRent,
    rent: capacity > 3 ? 400000 : null,
  })
const double = await create(2, 1200000)
const large = await create(7)
const add = (name) => api('residents', { name, anchor: ago(6) })
const a = await add('First'),
  b = await add('Second')
const beds = (await api('housing')).beds
const [one, two] = beds.filter((x) => x.room_id === double)
const seven = beds.filter((x) => x.room_id === large)
assert.equal(seven.length, 7)
const active = async (id) =>
  (await api('housing')).stays.find((s) => s.resident_id === id && !s.ends_on)
const action = (id, op, payload, status) => api('residents/' + id + '/' + op, payload, status)
await action(a, 'check-in', { bed: one.id, date: ago(6) })
const original = await active(a)
await action(a, 'transfer', { occupancy: original.id, bed: one.id, date: ago(4), exclusive: true })
const solo = await active(a)
assert.equal(solo.exclusive, true)
assert.equal(solo.monthly_rent_paise, 1200000)
assert.equal(solo.required_deposit_paise, 600000)
const ledger = await api('finance/' + a)
assert.ok(
  ledger.lines.some(
    (l) =>
      l.kind === 'ADJUSTMENT' &&
      l.account === 'OPERATING' &&
      l.amount_paise > 0 &&
      l.effective_on > today,
  ),
)
assert.ok(
  ledger.lines.some(
    (l) => l.kind === 'ADJUSTMENT' && l.account === 'DEPOSIT' && l.amount_paise === 300000,
  ),
)
await action(b, 'check-in', { bed: two.id, date: ago(3) }, 409)
await action(a, 'transfer', { occupancy: solo.id, bed: one.id, date: ago(2), exclusive: false })
assert.equal((await active(a)).monthly_rent_paise, 600000)
await action(b, 'check-in', { bed: two.id, date: ago(3) }, 409)
await action(b, 'check-in', { bed: two.id, date: ago(2) })
const shared = await active(a)
await action(
  a,
  'transfer',
  { occupancy: shared.id, bed: one.id, date: ago(1), exclusive: true },
  409,
)
assert.equal((await active(a)).id, shared.id)
await api(
  'reconciliations',
  {
    key: randomUUID(),
    type: 'STAY',
    id: shared.id,
    start: shared.starts_on,
    bed: one.id,
    exclusive: true,
    amount: 1200000,
    deposit: 600000,
    reason: 'Conflict test',
  },
  409,
)
const move = { occupancy: shared.id, bed: seven[0].id, date: ago(1), exclusive: true }
await action(a, 'transfer', move, 409)
await action(a, 'transfer', { ...move, rent: 2100000 })
await action(a, 'checkout', { occupancy: (await active(a)).id, date: today })
const c = await add('Third'),
  d = await add('Fourth')
const race = await Promise.all(
  [c, d].map((id, i) =>
    fetch('http://127.0.0.1:15180/api/residents/' + id + '/check-in', {
      method: 'POST',
      headers,
      body: JSON.stringify({ date: today, bed: seven[i + 1].id, exclusive: true, rent: 2100000 }),
    }),
  ),
)
assert.deepEqual(race.map((r) => r.status).sort(), [200, 409])
console.log(
  'Exclusive pricing, carry, conversion, history, rollback, checkout and concurrency passed',
)
