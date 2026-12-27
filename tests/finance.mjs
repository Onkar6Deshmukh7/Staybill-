import assert from 'node:assert/strict'
import { randomUUID as uuid } from 'node:crypto'
import { headers } from './auth.mjs'

const root = 'http://127.0.0.1:15180/api/'
async function api(path, body, expected = 200, auth = headers, method = body ? 'POST' : 'GET') {
  const result = await fetch(root + path, {
    method,
    headers: auth,
    body: body && JSON.stringify(body),
  })
  const text = await result.text()
  assert.equal(result.status, expected, path + ' ' + text.slice(0, 240))
  return text && JSON.parse(text)
}
const snapshot = () => api('housing')
const finance = () => api('finance')
const statement = (id) => api('finance/' + id)
const cmd = (kind, body = {}, status = 200) =>
  api('finance', { key: uuid(), kind, ...body }, status)
const today = (await snapshot()).today
function day(offset) {
  const d = new Date(today + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + offset)
  return d.toISOString().slice(0, 10)
}
const start = day(-12)
const tag = uuid()
const building = await api('buildings', {
  name: 'Test ' + tag,
  single: 620000,
  doubleRent: 310000,
  triple: 250000,
})
const room = await api('rooms', { label: 'A', building, capacity: 2 })
const other = await api('rooms', { label: 'B', building, capacity: 1 })
const add = (name) => api('residents', { name: name + tag, anchor: start })
const a = await add('Ana'),
  b = await add('Ben')
const beds = (await snapshot()).beds
const [first, second] = beds.filter((b) => b.room_id === room)
const upgrade = beds.find((b) => b.room_id === other)
await api('housing', null, 401, {})
const { key } = await api('residents/' + a + '/access', {})
const token = { Authorization: 'Bearer ' + key }
assert.equal((await api('me', null, 200, token)).person.full_name, 'Ana' + tag)
await api('finance/' + b, null, 403, token)
await api('housing', null, 403, token)
await api('finance', { kind: 'RUN' }, 403, token)
await api('residents/' + a + '/access', null, 200, headers, 'DELETE')
await api('me', null, 401, token)
console.log('Resident access isolated and revocable')

const payment = {
  resident: a,
  amount: 100000,
  date: start,
  reference: uuid(),
  method: 'UPI',
  account: 'OPERATING',
  key: uuid(),
}
await cmd('PAYMENT', payment)
await cmd('PAYMENT', payment)
await cmd('PAYMENT', { ...payment, amount: 200000 }, 409)
await cmd('PAYMENT', { ...payment, key: uuid() }, 409)
assert.equal((await statement(a)).balance, -100000)
await api('residents/' + a + '/check-in', { bed: first.id, date: start })
const initial = await statement(a)
assert.equal(initial.lines.find((l) => l.kind === 'RENT').amount_paise, 310000)
assert.equal(initial.lines.filter((l) => l.kind === 'PENALTY').length, 6)
await cmd('RUN')
assert.equal((await statement(a)).lines.length, initial.lines.length)
await cmd('PAYMENT', { ...payment, key: uuid(), reference: uuid(), amount: 210000, date: day(-6) })
const paid = await statement(a)
assert.equal(paid.balance, 155000)
await cmd('PAYMENT', {
  ...payment,
  key: uuid(),
  reference: uuid(),
  amount: 155000,
  account: 'DEPOSIT',
})
assert.equal((await statement(a)).balance, 0)
console.log('Advance, partial, duplicate, deposit, overdue days and backdated payment passed')

await api('residents/' + b + '/check-in', { bed: second.id, date: day(-10) })
const old = (await snapshot()).stays.find((s) => s.resident_id === a)
await api('residents/' + a + '/transfer', { occupancy: old.id, bed: upgrade.id, date: day(-8) })
const transferred = await statement(a)
assert.ok(
  transferred.lines.some(
    (l) => l.kind === 'ADJUSTMENT' && l.effective_on > today && l.account === 'DEPOSIT',
  ),
)
assert.ok(
  transferred.lines.some(
    (l) => l.kind === 'ADJUSTMENT' && l.effective_on > today && l.account === 'OPERATING',
  ),
)
await cmd('ELECTRICITY', { room, date: start, end: day(-8), amount: 10001 })
const charge = async (id) =>
  (await statement(id)).lines.filter((l) => l.bill_start).reduce((s, l) => s + l.amount_paise, 0)
assert.equal(await charge(a), 7501)
assert.equal(await charge(b), 2500)
const bill = (await finance()).bills.find((x) => x.room_id === room)
const proposal = {
  type: 'BILL',
  id: bill.id,
  start,
  end: day(-8),
  amount: 12000,
  reason: 'Meter reading',
  key: uuid(),
}
const preview = (body) => api('reconciliations', body)
const approve = (id, status = 200) => api('reconciliations/' + id + '/approve', {}, status)
const stale = await preview(proposal)
assert.equal(await preview(proposal), stale)
assert.equal(await charge(a), 7501)
await cmd('CREDIT', { resident: b, date: today, amount: 1, note: 'Rounding' })
await approve(stale, 409)
await api('reconciliations/' + stale + '/cancel', {})
const id = await preview({ ...proposal, key: uuid() })
await Promise.all([approve(id), approve(id)])
assert.equal(await charge(a), 9000)
assert.equal(await charge(b), 3000)
const adjustments = (await statement(a)).lines.filter((l) => l.reconciliation_id === id)
assert.equal(adjustments.length, 1)
assert.ok(adjustments[0].original_id)
const move = (await snapshot()).stays.find((s) => s.resident_id === a && !s.ends_on)
const fix = await preview({
  key: uuid(),
  type: 'STAY',
  id: move.id,
  start: day(-9),
  bed: upgrade.id,
  amount: 600000,
  deposit: 300000,
  reason: 'Transfer one day earlier',
})
assert.equal(await charge(a), 9000)
await approve(fix)
assert.equal(await charge(a), 7500)
assert.equal(await charge(b), 4500)
assert.equal((await snapshot()).stays.find((s) => s.id === old.id).ends_on, day(-9))
console.log(
  'Carry, exact utility split, stale rejection, concurrent approval and transfer correction passed',
)

await api('residents/' + a + '/checkout', { occupancy: move.id, date: today })
await cmd('COMPLETE', { resident: a, confirmed: true }, 409)
await cmd('DEPOSIT_DEDUCTION', { resident: a, date: today, amount: 1000, note: 'Repair' })
const balance = (await statement(a)).balance
assert.ok(balance < 0)
await cmd('REFUND', {
  resident: a,
  date: today,
  amount: -balance,
  method: 'Cash',
  reference: uuid(),
})
await cmd('COMPLETE', { resident: a, confirmed: false }, 409)
await cmd('COMPLETE', { resident: a, confirmed: true })
assert.ok((await statement(a)).settlements[0].completed_at)
await cmd('CREDIT', { resident: a, date: today, amount: 1, note: 'Invalid' }, 409)
await cmd('RUN')
assert.equal((await statement(a)).balance, 0)
console.log('Checkout, deduction, refund, completion and closed account protection passed')
