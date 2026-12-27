export type Building = { id: number; name: string; archived: boolean }
export type Room = {
  id: number
  label: string
  building_id: number
  capacity: number
  rent_override_paise: number | null
  exclusive_rent_paise: number | null
  rent: number
  archived: boolean
}
export type Bed = { id: number; slot: number; room_id: number; enabled: boolean }
export type Resident = {
  id: number
  full_name: string
  billing_anchor: string
  deposit_paid: number
  archived: boolean
}
export type Stay = {
  id: number
  resident_id: number
  bed_id: number
  exclusive: boolean
  starts_on: string
  ends_on: string | null
  monthly_rent_paise: number
  required_deposit_paise: number
}
export type Housing = {
  checkInPayments?: boolean
  buildings: Building[]
  rooms: Room[]
  beds: Bed[]
  residents: Resident[]
  stays: Stay[]
  rates: { building_id: number; capacity: number; default_rent_paise: number }[]
  deposit: number
  today: string
}
export type Editor = {
  type: 'building' | 'room' | 'resident' | 'check-in' | 'transfer' | 'checkout' | 'policy'
  id?: number
  building?: number
}
export const types = ['Single', 'Double', 'Triple']
export const money = (value: number) =>
  (value < 0 ? '−₹' : '₹') +
  (Math.abs(value) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })
export const ordinal = (day: number) =>
  day + ([11, 12, 13].includes(day) ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[day % 10] ?? 'th'))
export const billingDay = (anchor: string) => ordinal(Number(anchor.slice(-2)))
export const date = (iso: string) =>
  new Date(iso + 'T00:00:00').toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })

export function inventory(data: Housing) {
  const buildings = data.buildings.filter((b) => !b.archived)
  const rooms = data.rooms.filter(
    (r) => !r.archived && buildings.some((b) => b.id === r.building_id),
  )
  const beds = data.beds.filter((b) => b.enabled && rooms.some((r) => r.id === b.room_id))
  const current = data.stays.filter((s) => !s.ends_on)
  const reserved = new Set(current.filter((s) => s.exclusive).map((s) => bedRoom(s.bed_id).id))
  const available = beds.filter(
    (b) => !reserved.has(b.room_id) && !current.some((s) => s.bed_id === b.id),
  )
  const buildingName = (id: number) => data.buildings.find((b) => b.id === id)!.name
  function bedRoom(id: number) {
    const bed = data.beds.find((b) => b.id === id)!
    return data.rooms.find((r) => r.id === bed.room_id)!
  }
  function location(id: number) {
    const room = bedRoom(id)
    return (
      buildingName(room.building_id) +
      ' · ' +
      room.label +
      ' · Bed ' +
      data.beds.find((b) => b.id === id)!.slot
    )
  }
  return { buildings, rooms, beds, current, available, reserved, buildingName, bedRoom, location }
}

export async function request(path: string, method = 'GET', body?: object) {
  const response = await fetch('/api/' + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + sessionStorage.getItem('access'),
    },
    body: JSON.stringify(body),
    cache: 'no-store',
    signal: AbortSignal.timeout(60000),
  })
  const result = await response.json().catch(() => null)
  if (response.status === 401 || response.status === 403) {
    sessionStorage.removeItem('access')
    window.dispatchEvent(new Event('unauthorized'))
    throw Error('Invalid or expired access key.')
  }
  if (!response.ok)
    throw Error(result?.message || 'Request failed. Refresh and check your entries.')
  return result
}
