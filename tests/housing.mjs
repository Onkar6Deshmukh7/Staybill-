// Run only against the isolated Compose QA project. Creates test records.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { headers } from './auth.mjs'

const base = 'http://127.0.0.1:15180/api/'
const key = randomUUID()
async function call(path, body, method = 'POST', expected = 200) {
  const res = await fetch(base + path, {
    method,
    headers,
    body: JSON.stringify(body),
  })
  const text = await res.text()
  assert.equal(res.status, expected, path + ' ' + text)
  return text && JSON.parse(text)
}
const snapshot = () => call('housing', undefined, 'GET')
const building = await call('buildings', {
  name: key,
  single: 1000000,
  doubleRent: 800001,
  triple: 600000,
})
const room = await call('rooms', { building, label: '101', capacity: 2 })
const ids = await Promise.all(
  ['A', 'B'].map((name) => call('residents', { name: name + key, anchor: '2025-02-01' })),
)
const initial = await snapshot()
const [first, second] = initial.beds.filter((b) => b.room_id === room)
const checkIn = { bed: first.id, date: '2025-02-01' }
const attempts = await Promise.all(
  ids.map((id) =>
    fetch(base + 'residents/' + id + '/check-in', {
      method: 'POST',
      headers,
      body: JSON.stringify(checkIn),
    }),
  ),
)
assert.deepEqual(attempts.map((r) => r.status).sort(), [200, 409])
const winner = ids[attempts.findIndex((r) => r.ok)]
const other = ids.find((id) => id !== winner)
const active = (data) => data.stays.find((s) => s.resident_id === winner && !s.ends_on)
const stay = active(await snapshot())
assert.equal(stay.monthly_rent_paise, 800001)
assert.equal(stay.required_deposit_paise, Math.round((800001 * initial.deposit) / 100))
await call('beds/' + first.id, { enabled: false }, 'PUT', 409)
await call('residents/' + other + '/check-in', { ...checkIn, bed: second.id })
const path = 'residents/' + winner
const transfer = { occupancy: stay.id, date: '2025-02-12', bed: second.id, rent: 765432 }
await call(path + '/transfer', transfer, 'POST', 409)
assert.equal(active(await snapshot()).id, stay.id, 'failed transfer must roll back')
const otherStay = (await snapshot()).stays.find((s) => s.resident_id === other)
await call('residents/' + other + '/checkout', { occupancy: otherStay.id, date: transfer.date })
await call(path + '/transfer', transfer)
await call(path + '/transfer', transfer, 'POST', 409)
const after = await snapshot()
assert.equal(after.residents.find((r) => r.id === winner).billing_anchor, '2025-02-01')
assert.equal(active(after).monthly_rent_paise, 765432)
assert.equal(after.stays.find((s) => s.id === stay.id).ends_on, transfer.date)
await call(path + '/checkout', { occupancy: active(after).id, date: '2025-02-13' })
assert.equal(active(await snapshot()), undefined)
await call('rooms/' + room, { building, label: '101', capacity: 2, archived: true }, 'PUT')
await call(path + '/check-in', { bed: first.id, date: '2025-03-01' }, 'POST', 409)
console.log('Housing API checks passed')
