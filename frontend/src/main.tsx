import { useState, useEffect } from 'react'
import { mount, signOut } from './Statement'
import Billing, { FinancialOverview } from './Billing'
import { Wallet, Zap, GitCompare, LogOut } from 'lucide-react'
import {
  LayoutDashboard,
  Building2,
  BedDouble,
  Users,
  Settings2,
  Plus,
  ArrowRight,
  RefreshCw,
  DoorOpen,
  Pencil,
  ChevronRight,
  UserPlus,
  CalendarDays,
  House,
  ClipboardList,
} from 'lucide-react'
import {
  inventory,
  billingDay,
  date,
  money,
  request,
  types,
  type Editor,
  type Housing,
} from './model'
import EditDialog from './Editor'
import './style.css'

const pages = [
  'Overview',
  'Buildings',
  'Rooms & beds',
  'Residents',
  'Settings',
  'Billing',
  'Electricity',
  'Reconciliation',
]
const icons = [LayoutDashboard, Building2, BedDouble, Users, Settings2, Wallet, Zap, GitCompare]

function App() {
  const [data, setData] = useState<Housing>()
  const [page, setPage] = useState(0)
  const [edit, setEdit] = useState<Editor>()
  const [error, setError] = useState('')
  const [filter, setFilter] = useState(0)
  const [search, setSearch] = useState('')
  const [showArchived, setArchived] = useState(false)
  const [health, setHealth] = useState('Checking')
  async function refresh() {
    setError('')
    try {
      const result = await request('housing')
      if (!result?.buildings) throw Error('No housing data returned.')
      setData(result)
      setHealth((await request('health'))?.status === 'UP' ? 'Operational' : 'Unavailable')
    } catch {
      setError('Unable to refresh. Check the backend connection and try again.')
      setHealth('Unavailable')
    }
  }
  useEffect(() => {
    void refresh()
  }, [])
  function go(index: number, building = 0) {
    setPage(index)
    setFilter(building)
    setSearch('')
    setArchived(false)
    window.scrollTo(0, 0)
  }
  if (!data)
    return (
      <main>
        {error || 'Loading StayBill…'} {error && <button onClick={refresh}>Retry</button>}
      </main>
    )
  const { buildings, rooms, beds, current, available, reserved, buildingName, location, bedRoom } =
    inventory(data)
  const residents = data.residents.filter((r) => !r.archived)
  const visibleBuildings = data.buildings.filter((b) => b.archived === showArchived)
  const visibleRooms = data.rooms.filter(
    (r) =>
      r.archived === showArchived &&
      buildings.some((b) => b.id === r.building_id) &&
      (!filter || filter === r.building_id),
  )
  const visiblePeople = data.residents.filter(
    (r) => r.archived === showArchived && r.full_name.toLowerCase().includes(search.toLowerCase()),
  )
  const addBuilding = () => setEdit({ type: 'building' })
  const addRoom = () => setEdit({ type: 'room', building: filter || undefined })
  const addResident = () => setEdit({ type: 'resident' })
  const step = !buildings.length
    ? 0
    : !rooms.length
      ? 1
      : !residents.some((p) => !data.stays.some((s) => s.resident_id === p.id))
        ? 2
        : 3
  const add = page === 0 ? step : page - 1
  const actions = [addBuilding, addRoom, addResident, () => go(3)]
  const titles = ['Add building', 'Add room', 'Add resident', 'View residents']
  async function toggle(id: number, enabled: boolean) {
    try {
      await request('beds/' + id, 'PUT', { enabled })
      await refresh()
    } catch (e) {
      setError((e as Error).message)
    }
  }
  const archivedToggle = (
    <label className="check">
      <input
        type="checkbox"
        checked={showArchived}
        onChange={(e) => setArchived(e.target.checked)}
      />{' '}
      Archived only
    </label>
  )
  return (
    <>
      <aside>
        <div className="brand">
          <span>
            <House size={22} />
          </span>
          StayBill
        </div>
        <nav>
          {[0, 1, 2, 3, 5, 6, 7, 4].map((i) => {
            const name = pages[i]
            const Icon = icons[i]
            return (
              <button key={name} className={page === i ? 'active' : ''} onClick={() => go(i)}>
                <Icon size={19} />
                {name}
              </button>
            )
          })}
        </nav>
        <div className="profile">
          <b>A</b>
          <div>
            Admin<small>StayBill</small>
          </div>
        </div>
      </aside>
      <main>
        <header className="row">
          <span>
            <CalendarDays size={17} />
            {date(data.today)}
          </span>
          <div className="buttons">
            <button onClick={refresh} title="Refresh data">
              <RefreshCw size={15} /> Refresh
            </button>
            <button onClick={signOut}>
              <LogOut />
              Sign out
            </button>
          </div>
        </header>
        <div className="row heading">
          <h1>{pages[page]}</h1>
          {page < 4 && (
            <button
              className="primary"
              disabled={add === 1 && !buildings.length}
              onClick={actions[add]}
            >
              {add === 3 ? <Users /> : <Plus />}
              {titles[add]}
            </button>
          )}
        </div>
        {error && <p role="alert">{error}</p>}
        {page === 0 && (
          <>
            <div className="metrics">
              {[buildings.length, rooms.length, available.length, current.length].map((n, i) => {
                const Icon = [Building2, DoorOpen, BedDouble, Users][i]
                return (
                  <button key={i} onClick={() => go([1, 2, 2, 3][i])}>
                    <span className={'tile t' + i}>
                      <Icon size={21} />
                    </span>
                    <div>
                      <small>{['Buildings', 'Rooms', 'Available beds', 'Checked in'][i]}</small>
                      <strong>{n}</strong>
                    </div>
                  </button>
                )
              })}
            </div>
            {!data.stays.length && (
              <div className="welcome">
                <div>
                  <small>GETTING STARTED</small>
                  <h2>
                    {
                      [
                        'Add your first building',
                        'Set up your rooms',
                        'Register your first resident',
                        'Ready for check-in',
                      ][step]
                    }
                  </h2>
                  <p>
                    {
                      [
                        'Set monthly rents for single, double and triple rooms.',
                        'Choose a room type to create its beds automatically.',
                        'Set the billing date before assigning a bed.',
                        'Open Residents and choose Check in to assign an available bed.',
                      ][step]
                    }
                  </p>
                  <button className="link" onClick={actions[step]}>
                    {titles[step]} <ArrowRight />
                  </button>
                </div>
                <div className="sky" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                  <i />
                </div>
              </div>
            )}
            <FinancialOverview data={data} go={go} />
            <div className="columns">
              <section>
                <div className="row">
                  <h2>Building occupancy</h2>
                  <button className="link" onClick={() => go(1)}>
                    View all <ChevronRight />
                  </button>
                </div>
                {!buildings.length && <Empty text="No buildings yet" />}
                {buildings.map((b) => {
                  const total = beds.filter((bed) =>
                    rooms.some((r) => r.id === bed.room_id && r.building_id === b.id),
                  )
                  const used = total.filter(
                    (bed) => reserved.has(bed.room_id) || current.some((s) => s.bed_id === bed.id),
                  ).length
                  return (
                    <button className="occupancy" key={b.id} onClick={() => go(2, b.id)}>
                      <span className="row">
                        {b.name}
                        <small>
                          {used} / {total.length} beds reserved
                        </small>
                      </span>
                      <progress max={total.length || 1} value={used} />
                    </button>
                  )
                })}
              </section>
              <section>
                <h2>Quick actions</h2>
                {['Add building', 'Add room', 'Add resident'].map((title, i) => {
                  const Icon = [Building2, BedDouble, UserPlus][i]
                  return (
                    <button
                      className="quick"
                      key={i}
                      disabled={i === 1 && !buildings.length}
                      onClick={actions[i]}
                    >
                      <Icon />
                      {title}
                      <ChevronRight />
                    </button>
                  )
                })}
              </section>
            </div>
          </>
        )}
        {page === 1 && (
          <>
            {archivedToggle}
            {!visibleBuildings.length && <Empty text="No buildings to display" />}
            {visibleBuildings.map((b) => (
              <section key={b.id}>
                <div className="row">
                  <h2>{b.name}</h2>
                  <button onClick={() => setEdit({ type: 'building', id: b.id })}>
                    <Pencil /> Edit
                  </button>
                </div>
                <div className="terms">
                  {data.rates
                    .filter((r) => r.building_id === b.id && r.capacity <= 3)
                    .map((r) => (
                      <span key={r.capacity}>
                        {types[r.capacity - 1]} <strong>{money(r.default_rent_paise)}</strong> /
                        month
                      </span>
                    ))}
                </div>
                {!showArchived && (
                  <button className="link" onClick={() => go(2, b.id)}>
                    Manage rooms <ArrowRight />
                  </button>
                )}
              </section>
            ))}
          </>
        )}
        {page === 2 && (
          <>
            <div className="row tools">
              <select
                aria-label="Filter by building"
                value={filter}
                onChange={(e) => setFilter(Number(e.target.value))}
              >
                <option value={0}>All buildings</option>
                {buildings.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
              {archivedToggle}
            </div>
            {!visibleRooms.length && (
              <Empty text={buildings.length ? 'No rooms to display' : 'Add a building first'} />
            )}
            {visibleRooms.map((r) => (
              <section key={r.id}>
                <div className="row">
                  <h2>
                    {buildingName(r.building_id)} · {r.label}
                  </h2>
                  <button onClick={() => setEdit({ type: 'room', id: r.id })}>
                    <Pencil /> Edit
                  </button>
                </div>
                <p>
                  {types[r.capacity - 1] ?? r.capacity + ' beds'} · {money(r.rent)} per resident /
                  month
                  {r.capacity > 1 && (
                    <>
                      {' '}
                      · Exclusive{' '}
                      {r.exclusive_rent_paise == null
                        ? 'by agreement'
                        : money(r.exclusive_rent_paise) + ' / month'}
                    </>
                  )}
                  {reserved.has(r.id) && <strong> · Reserved exclusively</strong>}
                </p>
                {!showArchived &&
                  data.beds
                    .filter((b) => b.room_id === r.id)
                    .map((b) => {
                      const stay = current.find((s) => s.bed_id === b.id)
                      return (
                        <div key={b.id} className="row bed">
                          <span>
                            Bed {b.slot} ·{' '}
                            {stay
                              ? residents.find((p) => p.id === stay.resident_id)?.full_name
                              : b.enabled
                                ? reserved.has(r.id)
                                  ? 'Reserved for exclusive stay'
                                  : 'Available'
                                : 'Disabled'}
                          </span>
                          {!stay && !reserved.has(r.id) && (
                            <button onClick={() => toggle(b.id, !b.enabled)}>
                              {b.enabled ? 'Disable' : 'Enable'}
                            </button>
                          )}
                        </div>
                      )
                    })}
              </section>
            ))}
          </>
        )}
        {page === 3 && (
          <>
            <div className="row tools">
              <input
                type="search"
                aria-label="Search residents"
                placeholder="Search residents"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              {archivedToggle}
            </div>
            {!visiblePeople.length && <Empty text="No residents to display" />}
            {visiblePeople.map((p) => {
              const stay = current.find((s) => s.resident_id === p.id)
              const history = data.stays.filter((s) => s.resident_id === p.id)
              let roomStart = stay?.starts_on
              if (stay) {
                const roomId = bedRoom(stay.bed_id).id
                for (const prior of history.slice(1)) {
                  if (prior.ends_on !== roomStart || bedRoom(prior.bed_id).id !== roomId) break
                  roomStart = prior.starts_on
                }
              }
              return (
                <section key={p.id}>
                  <div className="row">
                    <h2>{p.full_name}</h2>
                    <button onClick={() => setEdit({ type: 'resident', id: p.id })}>
                      <Pencil /> Edit
                    </button>
                  </div>
                  <p>
                    {stay
                      ? location(stay.bed_id) + (stay.exclusive ? ' · Exclusive' : '')
                      : history.length
                        ? 'Checked out'
                        : 'No active stay'}{' '}
                  </p>
                  <div className="stay-facts">
                    <div>
                      <small>First check-in</small>
                      <b>
                        {history.length
                          ? date(history[history.length - 1].starts_on)
                          : 'Not checked in'}
                      </b>
                    </div>
                    {stay && (
                      <div>
                        <small>In this room since</small>
                        <b>{date(roomStart!)}</b>
                      </div>
                    )}
                    <div>
                      <small>Monthly billing day</small>
                      <b>{billingDay(p.billing_anchor)}</b>
                    </div>
                  </div>
                  {stay && (
                    <p>
                      Rent {money(stay.monthly_rent_paise)} / month · Deposit required{' '}
                      {money(stay.required_deposit_paise)} · Total deposit paid{' '}
                      {money(p.deposit_paid)}
                    </p>
                  )}
                  <div className="buttons">
                    <button onClick={() => go(5, p.id)}>View bills & payments</button>
                    {!showArchived &&
                      (stay ? (
                        <>
                          <button onClick={() => setEdit({ type: 'transfer', id: p.id })}>
                            Change room or sharing
                          </button>
                          <button onClick={() => go(7, stay.id)}>Correct stay</button>
                          <button onClick={() => setEdit({ type: 'checkout', id: p.id })}>
                            Check out
                          </button>
                        </>
                      ) : (
                        !history.length && (
                          <button onClick={() => setEdit({ type: 'check-in', id: p.id })}>
                            Check in
                          </button>
                        )
                      ))}
                  </div>
                  {!!history.length && (
                    <details>
                      <summary>Stay history ({history.length})</summary>
                      {history.map((s) => (
                        <p key={s.id}>
                          {date(s.starts_on)} – {s.ends_on ? date(s.ends_on) : 'Present'} ·{' '}
                          {location(s.bed_id)} {s.exclusive && '· Exclusive'} ·{' '}
                          {money(s.monthly_rent_paise)} / month
                        </p>
                      ))}
                    </details>
                  )}
                </section>
              )
            })}
          </>
        )}
        {page >= 4 && (
          <Billing key={page} data={data} page={page} initial={filter} refresh={refresh} />
        )}
        {page === 4 && (
          <>
            <section>
              <div className="row">
                <h2>Security deposit</h2>
                <button onClick={() => setEdit({ type: 'policy' })}>
                  <Pencil /> Edit
                </button>
              </div>
              <p>{data.deposit}% of monthly rent for new stays</p>
            </section>
            <section>
              <h2>System status</h2>
              <p>Web interface · Operational</p>
              <p>API &amp; database · {health}</p>
              <button onClick={refresh}>Check again</button>
            </section>
          </>
        )}
      </main>
      {edit && (
        <EditDialog
          data={data}
          edit={edit}
          close={() => setEdit(undefined)}
          saved={() => {
            setEdit(undefined)
            setArchived(false)
            setSearch('')
            void refresh()
          }}
        />
      )}
    </>
  )
}

function Empty({ text }: { text: string }) {
  return (
    <div className="empty">
      <ClipboardList size={28} />
      {text}
    </div>
  )
}

mount(<App />)
