// Use the isolated Compose QA database only. Default deposit policy is 50%.
import assert from 'node:assert/strict'
import { randomUUID as uuid } from 'node:crypto'
import { headers } from './auth.mjs'

async function api(path, body, expected = 200) {
  const response = await fetch('http://127.0.0.1:15180/api/' + path, {
    headers,
    method: body ? 'POST' : 'GET',
    body: JSON.stringify(body),
  })
  const text = await response.text()
  assert.equal(response.status, expected, path + ' ' + text.slice(0, 150))
  return text && JSON.parse(text)
}

const { today, deposit } = await api('housing')
assert.equal(deposit, 50)
const day = (iso, offset) =>
  new Date(Date.parse(iso) + offset * 86400000).toISOString().slice(0, 10)
const month = (iso, offset) => {
  const d = new Date(iso)
  d.setUTCMonth(d.getUTCMonth() + offset, 4)
  return d.toISOString().slice(0, 10)
}
const building = await api('buildings', { name: uuid(), single: 0, doubleRent: 2000000, triple: 0 })
for (const keepDeposit of [true, false]) {
  // Pick the latest cycle with at least ten occupied days.
  const dec = month(today, Number(today.slice(-2)) >= 13 ? 0 : -1)
  const nov = month(dec, -1),
    jan = month(dec, 1)
  const days = (Date.parse(jan) - Date.parse(dec)) / 86400000
  const change = day(dec, 9)
  const room = async (label, rent) => {
    const id = await api('rooms', { building, label: label + keepDeposit, capacity: 2, rent })
    return (await api('housing')).beds.find((b) => b.room_id === id).id
  }
  const bed = await room('A101', 2000000),
    target = await room('B503', 1500000)
  const body = { name: uuid(), billingDay: 4, checkIn: { date: nov, bed } }
  const resident = await api('residents', body)
  const rejectedName = uuid()
  await api('residents', { ...body, name: rejectedName }, 409)
  assert.ok(!(await api('housing')).residents.some((p) => p.full_name === rejectedName))
  assert.equal((await api('housing')).residents.filter((p) => p.full_name === body.name).length, 1)
  const occupancy = (await api('housing')).stays.find((s) => s.resident_id === resident).id
  const pay = (date, amount, account = 'OPERATING') =>
    api('finance', {
      key: uuid(),
      resident,
      date,
      amount,
      account,
      kind: 'PAYMENT',
      method: 'UPI',
      reference: uuid(),
    })
  await pay(nov, 2000000)
  await pay(nov, 1000000, 'DEPOSIT')
  await pay(dec, 2000000)
  const transfer = 'residents/' + resident + '/transfer'
  await api(transfer, { bed: target, occupancy, date: nov }, 409)
  await api(transfer, { bed: target, occupancy, date: change, keepDeposit })
  const rent = Math.round((9 * 2000000 + (days - 9) * 1500000) / days)
  const due = 1500000 + rent - 2000000 - (keepDeposit ? 0 : 250000)
  const statement = () => api('finance/' + resident)
  const result = await statement()
  assert.equal(result.nextBill.deposit, keepDeposit ? 1000000 : 750000)
  if (today < jan) {
    assert.equal(result.nextBill.date, jan)
    assert.equal(result.nextBill.cycleRent, rent)
    assert.deepEqual(
      result.nextBill.segments.map((s) => s.days),
      [9, days - 9],
    )
    assert.equal(result.balance + result.nextBill.rent, due)
  } else {
    await pay(jan, due)
    assert.equal((await statement()).balance, 0)
  }
  await api('finance', { kind: 'RUN', key: uuid() })
  const synced = await statement()
  assert.equal(synced.balance, today < jan ? due - 1500000 : 0)
  console.log({ keepDeposit, nov, dec, change, jan, due })
}

// A paid deposit reduction covers part of the next rent, even after the grace period.
const cycle = month(today, Number(today.slice(-2)) >= 12 ? 0 : -1)
const previous = month(cycle, -1)
const previousDays = (Date.parse(cycle) - Date.parse(previous)) / 86400000
const twoBeds = async (label) => {
  const room = await api('rooms', { building, label, capacity: 2 })
  return (await api('housing')).beds.filter((b) => b.room_id === room)
}
const [one, two] = await twoBeds('Correction')
const resident = await api('residents', {
  name: uuid(),
  billingDay: 4,
  checkIn: { date: today, bed: one.id },
})
const old = (await api('housing')).stays.find((s) => s.resident_id === resident)
const preview = await api('reconciliations', {
  type: 'STAY',
  id: old.id,
  key: uuid(),
  start: previous,
  amount: 2000000,
  deposit: 1000000,
  bed: one.id,
  reason: 'Correct first check-in',
})
await api('reconciliations/' + preview + '/approve', {})
const payment = (date, amount, account = 'OPERATING') =>
  api('finance', {
    key: uuid(),
    resident,
    date,
    amount,
    account,
    kind: 'PAYMENT',
    method: 'UPI',
    reference: uuid(),
  })
await payment(previous, 2000000)
await payment(previous, 1000000, 'DEPOSIT')
await api('residents/' + resident + '/transfer', {
  occupancy: old.id,
  date: day(previous, 9),
  bed: two.id,
  rent: 1500000,
  keepDeposit: false,
})
const amount = Math.round(1500000 + (500000 * 9) / previousDays)
await payment(cycle, 1500000 + amount - 2000000 - 250000)
const settled = await api('finance/' + resident)
assert.equal(settled.balance, 0)
console.log('Corrected original check-in, deposit credit and late fees passed')

// Two moves before checkout. Only occupied nights count, even with a prepaid month.
const billDate = month(today, Number(today.slice(-2)) >= 4 ? 0 : -1)
const start = month(billDate, -1)
const cycleDays = (Date.parse(billDate) - Date.parse(start)) / 86400000
const [firstBed, lastBed] = await twoBeds('Multiple moves')
const [middleBed] = await twoBeds('Short stay')
const guest = await api('residents', {
  name: uuid(),
  billingDay: 4,
  checkIn: { date: start, bed: firstBed.id, rent: 2000001 },
})
const active = async () =>
  (await api('housing')).stays.find((s) => s.resident_id === guest && !s.ends_on).id
const entry = (kind, amount, account = 'OPERATING', status = 200) =>
  api('finance', {
    key: uuid(), resident: guest, date: kind === 'PAYMENT' ? start : today,
    kind, amount, account, method: 'UPI', reference: uuid(), note: 'Checkout test',
  }, status)
await entry('PAYMENT', 2000001)
await entry('PAYMENT', 800000, 'DEPOSIT')
const move = async (bed, offset, rent) =>
  api('residents/' + guest + '/transfer', {
    occupancy: await active(), date: day(start, offset), bed: bed.id, rent, keepDeposit: false,
  })
await move(middleBed, 3, 1800007)
await move(lastBed, 7, 1500000)
const account = () => api('finance/' + guest)
const weighted = (lastDays) =>
  Math.round((3 * 2000001 + 4 * 1800007 + lastDays * 1500000) / cycleDays)
const nextDue = weighted(cycleDays - 7) - 2000001 + 1500000 - 50000
// Only 500 of the 8,000 paid is available above the 7,500 requirement.
await entry('PAYMENT', nextDue - 1)
const lateDays = Math.max(0, (Date.parse(today) - Date.parse(billDate)) / 86400000 - 6)
assert.equal((await account()).balance, 1 + lateDays * 10000)
await entry('PAYMENT', 1)
await api('finance', { kind: 'RUN', key: uuid() })
assert.equal((await account()).balance, 0)
await api('residents/' + guest + '/checkout', { occupancy: await active(), date: day(start, 12) })
const credit = 2000001 + 800000 + nextDue - weighted(5)
assert.equal((await account()).balance, -credit)
await entry('DEPOSIT_DEDUCTION', 750001, 'DEPOSIT', 409)
await entry('DEPOSIT_DEDUCTION', 1, 'DEPOSIT')
await entry('REFUND', credit, 'OPERATING', 409)
await entry('REFUND', credit - 1)
await api('finance', { kind: 'COMPLETE', resident: guest, key: uuid(), confirmed: true })
await api('finance', { kind: 'RUN', key: uuid() })
assert.equal((await account()).balance, 0)
console.log('Multiple moves, partial deposit, early checkout and one-paise refund limits passed')

// Collect before billing runs. Entry time must never substitute for receipt time.
const [early, late] = await twoBeds('Opening receipts')
const arrived = day(today, -12)
const terms = {
  asOf: today, confirmed: true, expectedRent: 2000000,
  expectedDeposit: 1000000, expectedTotal: 3000000,
}
const checkIn = (bed, payments, status = 200) =>
  api('residents', {
    name: uuid(), billingDay: Number(arrived.slice(-2)),
    checkIn: { bed, date: arrived, payments },
  }, status)
const receipt = { account: 'OPERATING', date: arrived, amount: 2000000, method: 'Cash', reference: uuid() }
const count = (await api('housing')).residents.length
await checkIn(early.id, { ...terms, confirmed: false, paidOnSchedule: true }, 409)
await checkIn(early.id, { ...terms, expectedTotal: 1, paidOnSchedule: true }, 409)
await checkIn(early.id, { ...terms, receipts: [receipt, { ...receipt, account: 'DEPOSIT', amount: 1 }] }, 409)
assert.equal((await api('housing')).residents.length, count)
const onTime = await checkIn(early.id, { ...terms, paidOnSchedule: true })
const opening = await api('finance/' + onTime)
assert.equal(opening.balance, 0)
assert.equal(opening.lines.filter(l => l.kind === 'PAYMENT').length, 2)
assert.ok(!opening.lines.some(l => l.kind === 'PENALTY'))
const delayed = await api('residents', { name: uuid(), anchor: arrived })
await api('residents/' + delayed + '/check-in', {
  bed: late.id, date: arrived, payments: { ...terms, receipts: [
    { ...receipt, amount: 1999999 },
    { ...receipt, amount: 1, date: day(arrived, 8), reference: uuid() },
  ] },
})
const overdue = await api('finance/' + delayed)
assert.equal(overdue.lines.filter(l => l.kind === 'PENALTY').length, 2)
assert.equal(overdue.balance, 1000000 + 20000)
console.log('Opening payments, duplicate rollback and actual late dates passed')
