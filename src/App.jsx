import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ASSETS, fetchAll, fetchSpots } from './lib/marketApi'
import { buildRows, computeStats, evaluate } from './lib/arbitrage'
import { supabase } from './lib/supabase'
import Landing from './components/Landing'
import AuthModal from './components/AuthModal'

const DEFAULT_FILTERS = {
  asset: 'ALL',
  expiry: 'ALL',
  type: 'ALL',
  buyOn: 'ALL',
  minDiff: 0,
  minPct: 100,
  maxPct: 0,
  minPrice: 0,
  // Fee model (dono exchanges ke official options docs ke hisaab se):
  // fee = min(taker% × notional, cap% × premium). Delta cap 3.5%, Bybit cap 5%.
  delta: { taker: 0.01, cap: 3.5 },
  bybit: { taker: 0.01, cap: 5 },
  qty: 1,
  onlyProfitable: false,
}

const DEFAULT_INTERVAL = 4
// Header ticker ka live spot poll interval (options chain se alag, halka feed).
const SPOT_INTERVAL_MS = 2000
// Trend graphs ke session samples (page reload par reset ho jate hain).
const EDGE_HISTORY_MAX = 120 // ~8 min @ 4s options refresh

const COLUMNS = [
  { key: 'asset', label: 'Asset', align: 'left' },
  { key: 'expiry', label: 'Expiry', align: 'left', sort: 'exp' },
  { key: 'strike', label: 'Strike', align: 'right', sort: 'strike' },
  { key: 'cp', label: 'Type', align: 'left' },
  { key: 'deltaBid', label: 'Δ bid', align: 'right' },
  { key: 'deltaAsk', label: 'Δ ask', align: 'right' },
  { key: 'bybitBid', label: 'B bid', align: 'right' },
  { key: 'bybitAsk', label: 'B ask', align: 'right' },
  { key: 'buyOn', label: 'Buy on', align: 'left' },
  { key: 'buyAt', label: 'Buy @', align: 'right' },
  { key: 'sellOn', label: 'Sell on', align: 'left' },
  { key: 'sellAt', label: 'Sell @', align: 'right' },
  { key: 'diff', label: 'Diff $', align: 'right', sort: 'diff' },
  { key: 'pct', label: 'Diff %', align: 'right', sort: 'pct' },
  { key: 'fees', label: 'Fees $', align: 'right' },
  { key: 'net', label: 'Net $', align: 'right', sort: 'net' },
  { key: 'capital', label: 'Capital $', align: 'right', sort: 'capital' },
  { key: 'pnl', label: 'PnL $', align: 'right', sort: 'pnl' },
]

const fmt = (n) =>
  n == null || !Number.isFinite(n)
    ? '–'
    : n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

const pctFmt = (n) => (n == null || !Number.isFinite(n) ? '–' : `${n.toFixed(2)}%`)

const inputCls =
  'h-8 w-full rounded-md border border-line bg-black/40 px-2.5 font-mono text-[13px] tabular-nums text-neutral-100 outline-none transition placeholder:text-neutral-400 focus:border-signal/40 focus:bg-black/60 focus:ring-1 focus:ring-signal/25'

/* --------- small helpers (trend samples + chart stats) --------- */

/* Sample add karo aur purane drop karke max tak cap rakho. */
const pushCapped = (map, key, sample, max) => {
  const prev = map[key]
  const arr = prev ? [...prev, sample] : [sample]
  return { ...map, [key]: arr.length > max ? arr.slice(arr.length - max) : arr }
}

const seriesStats = (samples, key) => {
  const vs = (samples ?? []).map((s) => s[key]).filter((v) => v != null)
  if (!vs.length) return null
  return { first: vs[0], last: vs[vs.length - 1], min: Math.min(...vs), max: Math.max(...vs) }
}

/* Kitne time ka data jama hua hai (trend card ke header me dikhane ke liye). */
const windowLabel = (samples) => {
  if (!samples || samples.length < 2) return '–'
  const span = Math.round((samples[samples.length - 1].t - samples[0].t) / 1000)
  return span >= 60 ? `${(span / 60).toFixed(1)} min` : `${span}s`
}

const clockOf = (t) =>
  new Date(t).toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' })

/* ----------------------- filter persistence (Supabase) ----------------------- */
/* Table: public.user_filters (user_id uuid PK, filters jsonb, updated_at timestamptz). */

const filtersMerge = (saved) =>
  !saved || typeof saved !== 'object'
    ? DEFAULT_FILTERS
    : {
        ...DEFAULT_FILTERS,
        ...saved,
        // onlyProfitable sirf UI ka transient bypass mode hai — reload par hamesha off.
        onlyProfitable: false,
        delta: { ...DEFAULT_FILTERS.delta, ...(saved.delta || {}) },
        bybit: { ...DEFAULT_FILTERS.bybit, ...(saved.bybit || {}) },
      }

async function loadUserFilters(userId) {
  const { data, error } = await supabase
    .from('user_filters')
    .select('filters')
    .eq('user_id', userId)
    .maybeSingle()
  if (error) {
    console.warn('[ScaleIn] filter load failed:', error.message)
    return null
  }
  return data?.filters ?? null
}

async function saveUserFilters(userId, filters) {
  // onlyProfitable transient bypass mode hai — ise save nahi karte,
  // taaki page refresh ke baad normal filters wapas apply hon.
  const persisted = { ...filters, onlyProfitable: false }
  const { error } = await supabase
    .from('user_filters')
    .upsert(
      { user_id: userId, filters: persisted, updated_at: new Date().toISOString() },
      { onConflict: 'user_id' },
    )
  if (error) console.warn('[ScaleIn] filter save failed:', error.message)
}

/* ----------------------------- primitives ----------------------------- */

/* Asset coins — brand-colour disc + white mark (koi external image nahi). */
function BtcMark({ className = 'h-4 w-4' }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <circle cx="12" cy="12" r="10" fill="#f7931a" />
      <g fill="none" stroke="#fff" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
        <path d="M9.9 5.6v2.2" />
        <path d="M9.9 16.2v2.2" />
        <path d="M8.3 7.8h4a2.4 2.4 0 0 1 0 4.8h-4z" />
        <path d="M8.3 12.6h4.5a2.4 2.4 0 0 1 0 4.8H8.3z" />
      </g>
    </svg>
  )
}

function EthMark({ className = 'h-4 w-4' }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <circle cx="12" cy="12" r="10" fill="#627eea" />
      <g fill="#fff">
        <path d="M12 5 7.2 12.1 12 15.1l4.8-3z" opacity="0.7" />
        <path d="M12 5v10.1l4.8-3z" />
        <path d="M12 19 7.2 13.2 12 16.2l4.8-3z" opacity="0.7" />
        <path d="M12 19v-2.8l4.8-3z" />
      </g>
    </svg>
  )
}

function AssetIcon({ asset, className = 'h-4 w-4' }) {
  if (asset === 'BTC') return <BtcMark className={className} />
  if (asset === 'ETH') return <EthMark className={className} />
  return null
}

function Field({ label, hint, children }) {
  return (
    <label className="block">
      <span className="mb-1 flex items-center justify-between text-[11px] font-medium uppercase tracking-[0.12em] text-neutral-300">
        <span>{label}</span>
        {hint && <span className="font-mono text-[10px] tracking-normal text-neutral-400">{hint}</span>}
      </span>
      {children}
    </label>
  )
}

function Rail({ title, right, children }) {
  return (
    <div className="border-b border-line/70 px-3.5 py-3.5 last:border-b-0">
      <div className="mb-2.5 flex items-center justify-between">
        <h3 className="text-[11px] font-semibold uppercase tracking-[0.2em] text-neutral-300">{title}</h3>
        {right}
      </div>
      <div className="space-y-2.5">{children}</div>
    </div>
  )
}

function Segmented({ options, value, onChange }) {
  return (
    <div className="flex rounded-md border border-line bg-black/40 p-0.5">
      {options.map((o) => {
        const active = value === o.value
        return (
          <button
            key={o.value}
            type="button"
            onClick={() => onChange(o.value)}
            className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded px-2 py-1 text-[12px] font-medium transition ${
              active
                ? 'bg-signal/15 text-signal shadow-[inset_0_0_0_1px_rgba(5,223,114,0.3)]'
                : 'text-neutral-300 hover:text-white'
            }`}
          >
            {o.icon}
            <span>{o.label}</span>
          </button>
        )
      })}
    </div>
  )
}

function KPI({ label, value, sub, tone = 'flat', accent, onClick, active = false }) {
  const toneCls =
    tone === 'up' ? 'text-signal' : tone === 'down' ? 'text-loss' : 'text-neutral-100'
  const Tag = onClick ? 'button' : 'div'
  return (
    <Tag
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      aria-pressed={onClick ? active : undefined}
      className={`relative w-full overflow-hidden rounded-lg border px-3.5 py-3 text-left transition ${
        active
          ? 'border-signal/45 bg-signal/6'
          : 'border-line bg-panel hover:border-white/[0.14]'
      } ${onClick ? 'cursor-pointer active:scale-[0.99]' : ''}`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-[11px] font-medium uppercase tracking-[0.16em] text-neutral-300">
          {label}
        </span>
        {accent && (
          <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${active ? accent : 'bg-white/15'}`} />
        )}
      </div>
      <div className={`mt-2 font-mono text-[19px] font-semibold leading-none tabular-nums ${toneCls}`}>
        {value}
      </div>
      {sub && <div className="mt-1.5 truncate text-[11px] text-neutral-400">{sub}</div>}
    </Tag>
  )
}

function StatusDot({ health }) {
  const cls =
    health === 'live'
      ? 'bg-signal'
      : health === 'paused'
        ? 'bg-amber-400'
        : health === 'error'
          ? 'bg-loss'
          : 'bg-neutral-500'
  return (
    <span className="relative flex h-2 w-2">
      {health === 'live' && (
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-signal/60" />
      )}
      <span className={`relative inline-flex h-2 w-2 rounded-full ${cls}`} />
    </span>
  )
}

function VenueTag({ venue, tone = 'buy' }) {
  const cls =
    tone === 'buy'
      ? 'bg-signal/10 text-signal ring-signal/25'
      : 'bg-amber-400/10 text-amber-300 ring-amber-400/25'
  return (
    <span className={`inline-flex rounded px-1.5 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${cls}`}>
      {venue}
    </span>
  )
}

function IconBtn({ onClick, disabled, children, tone = 'default', title }) {
  const cls =
    tone === 'primary'
      ? 'bg-signal text-black hover:bg-emerald-300'
      : 'border border-line bg-panel text-neutral-300 hover:border-white/15 hover:text-white'
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-md px-2.5 text-[13px] font-medium transition disabled:opacity-40 ${cls}`}
    >
      {children}
    </button>
  )
}

/* Info icon — click par floating popover (portal se render, koi clipping nahi). */
function InfoTip({ children, label = 'Info' }) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState({ top: 0, right: 0 })
  const btnRef = useRef(null)
  const popRef = useRef(null)

  const toggle = () => {
    if (!open && btnRef.current) {
      const r = btnRef.current.getBoundingClientRect()
      setPos({ top: r.bottom + 6, right: window.innerWidth - r.right })
    }
    setOpen((o) => !o)
  }

  useEffect(() => {
    if (!open) return
    const close = () => setOpen(false)
    const onDown = (e) => {
      if (btnRef.current?.contains(e.target)) return
      if (popRef.current?.contains(e.target)) return
      setOpen(false)
    }
    const onKey = (e) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    window.addEventListener('resize', close)
    window.addEventListener('scroll', close, true)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('resize', close)
      window.removeEventListener('scroll', close, true)
    }
  }, [open])

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        aria-label={label}
        aria-expanded={open}
        onClick={toggle}
        className={`grid h-6 w-6 shrink-0 place-items-center rounded-md transition ${
          open
            ? 'bg-signal/10 text-signal'
            : 'text-neutral-400 hover:bg-white/6 hover:text-signal'
        }`}
      >
        <svg
          viewBox="0 0 24 24"
          className="h-4 w-4"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <circle cx="12" cy="12" r="9" />
          <path d="M12 11v5" />
          <path d="M12 8h.01" />
        </svg>
      </button>

      {open &&
        createPortal(
          <div
            ref={popRef}
            role="tooltip"
            style={{ top: pos.top, right: pos.right }}
            className="anim-up fixed z-50 w-62 rounded-lg border border-line bg-panel2 p-3 shadow-2xl shadow-black/60 ring-1 ring-white/3"
          >
            {children}
          </div>,
          document.body,
        )}
    </>
  )
}

function renderCell(r, c) {
  const prof = r.diff > 0
  const align = c.align === 'right' ? 'text-right' : 'text-left'
  const base = `whitespace-nowrap px-3 py-[8px] ${align}`
  switch (c.key) {
    case 'asset':
      return (
        <td key={c.key} className={`${base} font-semibold text-neutral-100`}>
          <span className="inline-flex items-center gap-1.5 rounded bg-white/6 px-1.5 py-0.5 text-[12px] font-semibold tracking-wide">
            <AssetIcon asset={r.asset} />
            {r.asset}
          </span>
        </td>
      )
    case 'expiry':
      return <td key={c.key} className={`${base} text-neutral-200`}>{r.expiry}</td>
    case 'strike':
      return <td key={c.key} className={`${base} text-neutral-100`}>{r.strike.toLocaleString()}</td>
    case 'cp':
      return (
        <td key={c.key} className={`${base}`}>
          <span className={`text-[12px] font-semibold ${r.cp === 'P' ? 'text-loss' : 'text-signal'}`}>
            {r.cp === 'P' ? 'PUT' : 'CALL'}
          </span>
        </td>
      )
    case 'deltaBid':
      return <td key={c.key} className={`${base} text-neutral-300`}>{fmt(r.delta.bid)}</td>
    case 'deltaAsk':
      return <td key={c.key} className={`${base} text-neutral-100`}>{fmt(r.delta.ask)}</td>
    case 'bybitBid':
      return <td key={c.key} className={`${base} text-neutral-300`}>{fmt(r.bybit.bid)}</td>
    case 'bybitAsk':
      return <td key={c.key} className={`${base} text-neutral-100`}>{fmt(r.bybit.ask)}</td>
    case 'buyOn':
      return <td key={c.key} className={base}><VenueTag venue={r.buyOn} tone="buy" /></td>
    case 'buyAt':
      return <td key={c.key} className={`${base} text-neutral-100`}>{fmt(r.buyAt)}</td>
    case 'sellOn':
      return <td key={c.key} className={base}><VenueTag venue={r.sellOn} tone="sell" /></td>
    case 'sellAt':
      return <td key={c.key} className={`${base} text-neutral-100`}>{fmt(r.sellAt)}</td>
    case 'diff':
      return (
        <td key={c.key} className={`${base} font-semibold ${prof ? 'text-signal' : 'text-neutral-300'}`}>
          {fmt(r.diff)}
        </td>
      )
    case 'pct':
      return (
        <td key={c.key} className={`${base} font-semibold ${prof ? 'text-signal' : 'text-neutral-300'}`}>
          {pctFmt(r.pct)}
        </td>
      )
    case 'fees':
      return <td key={c.key} className={`${base} text-amber-400/90`}>{fmt(r.fees)}</td>
    case 'net':
      return (
        <td key={c.key} className={`${base} font-semibold ${r.net > 0 ? 'text-signal' : 'text-neutral-300'}`}>
          {fmt(r.net)}
        </td>
      )
    case 'capital':
      return <td key={c.key} className={`${base} text-neutral-300`}>{fmt(r.capital)}</td>
    case 'pnl':
      return (
        <td
          key={c.key}
          className={`${base} font-semibold ${
            r.pnl > 0 ? 'text-signal' : r.pnl < 0 ? 'text-loss' : 'text-neutral-300'
          }`}
        >
          {fmt(r.pnl)}
        </td>
      )
    default:
      return <td key={c.key} className={base} />
  }
}

/* ----------------------------- detail view ----------------------------- */

/* Row identity — detail page ko live rows me lookup karne ke liye. */
const rowKeyOf = (r) => `${r.asset}|${r.expiry}|${r.strike}|${r.cp}`

/* --------------- chhota hash router (koi extra dependency nahi) ---------------
   #/                          → terminal
   #/arb/BTC/26FEB27/46000/C   → us contract ka detail page (alag page, modal nahi) */

const HOME_ROUTE = { type: 'list' }

function parseRoute(hash) {
  const parts = (hash || '').replace(/^#\/?/, '').split('/').filter(Boolean)
  if (parts[0] !== 'arb' || parts.length < 5) return HOME_ROUTE
  const [asset, expiry, strike, cp] = parts.slice(1, 5).map(decodeURIComponent)
  return { type: 'detail', key: `${asset}|${expiry}|${strike}|${cp}` }
}

function useHashRoute() {
  const [hash, setHash] = useState(() => window.location.hash)
  useEffect(() => {
    const onHash = () => setHash(window.location.hash)
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])
  const route = useMemo(() => parseRoute(hash), [hash])
  // key = row key → detail page; key = null → terminal wapas.
  const go = useCallback((key) => {
    if (!key) {
      if (window.location.hash) window.location.hash = '/'
      return
    }
    const encoded = key.split('|').map(encodeURIComponent).join('/')
    window.location.hash = `/arb/${encoded}`
  }, [])
  return [route, go]
}

function DetailStat({ label, value, tone = 'flat', hint }) {
  const color =
    tone === 'up'
      ? 'text-signal'
      : tone === 'down'
        ? 'text-loss'
        : tone === 'warn'
          ? 'text-amber-400'
          : 'text-neutral-100'
  return (
    <div className="rounded-lg border border-line bg-panel2/70 px-3 py-2.5">
      <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-neutral-400">{label}</div>
      <div className={`mt-1 font-mono text-[16px] font-semibold tabular-nums ${color}`}>{value}</div>
      {hint && <div className="mt-0.5 text-[11px] text-neutral-500">{hint}</div>}
    </div>
  )
}

function LegCard({ title, venue, price, fee, bid, ask, spot, tone }) {
  const accent = tone === 'buy' ? 'text-signal' : 'text-loss'
  return (
    <div className="rounded-xl border border-line bg-panel2/60 p-3.5">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-neutral-400">{title}</span>
        <VenueTag venue={venue} tone={tone} />
      </div>
      <div className="mt-2.5 flex items-end justify-between">
        <div>
          <div className="text-[10px] uppercase tracking-wider text-neutral-500">Entry price</div>
          <div className={`font-mono text-[20px] font-semibold tabular-nums ${accent}`}>${fmt(price)}</div>
        </div>
        <div className="text-right">
          <div className="text-[10px] uppercase tracking-wider text-neutral-500">Fee</div>
          <div className="font-mono text-[14px] tabular-nums text-amber-400/90">${fmt(fee)}</div>
        </div>
      </div>
      <div className="mt-2.5 grid grid-cols-3 gap-2 border-t border-line/60 pt-2 text-[11px]">
        <div><span className="text-neutral-500">Bid </span><span className="font-mono text-neutral-300">{fmt(bid)}</span></div>
        <div><span className="text-neutral-500">Ask </span><span className="font-mono text-neutral-300">{fmt(ask)}</span></div>
        <div><span className="text-neutral-500">Spot </span><span className="font-mono text-neutral-300">{fmt(spot)}</span></div>
      </div>
    </div>
  )
}

/* Gross diff → fees → net edge, ek chhota waterfall. */
function EdgeWaterfall({ row }) {
  const { diff, fees, net } = row
  const W = 520
  const H = 210
  const pad = { l: 48, r: 16, t: 20, b: 40 }
  const innerW = W - pad.l - pad.r
  const innerH = H - pad.t - pad.b
  const lo = Math.min(0, net)
  const hi = Math.max(diff, net, 0)
  const span = hi - lo || 1
  const yOf = (v) => pad.t + innerH * (1 - (v - lo) / span)

  const cols = [
    { label: 'Gross diff', from: 0, to: diff, color: '#05df72', val: diff },
    { label: 'Fees', from: net, to: diff, color: '#fb2c36', val: fees },
    { label: net >= 0 ? 'Net edge' : 'Net loss', from: 0, to: net, color: net >= 0 ? '#05df72' : '#fb2c36', val: net },
  ]
  const slot = innerW / cols.length
  const bw = Math.min(58, slot * 0.46)
  const ticks = [hi, (hi + lo) / 2, 0, lo].filter((v, i, a) => a.indexOf(v) === i)

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full">
      {ticks.map((t, i) => (
        <g key={i}>
          <line x1={pad.l} x2={W - pad.r} y1={yOf(t)} y2={yOf(t)} stroke="rgba(148,163,184,0.10)" strokeWidth="1" />
          <text x={pad.l - 8} y={yOf(t) + 3} textAnchor="end" fill="#71717a" fontSize="10" fontFamily="var(--font-mono)">
            {fmt(t)}
          </text>
        </g>
      ))}
      <line x1={pad.l} x2={W - pad.r} y1={yOf(0)} y2={yOf(0)} stroke="#3a4552" strokeWidth="1.2" />
      {cols.map((c, i) => {
        const cx = pad.l + slot * i + slot / 2
        const yTop = yOf(Math.max(c.from, c.to))
        const yBot = yOf(Math.min(c.from, c.to))
        const h = Math.max(2, yBot - yTop)
        return (
          <g key={c.label}>
            <rect x={cx - bw / 2} y={yTop} width={bw} height={h} rx="3" fill={c.color} opacity="0.88" />
            <text x={cx} y={yTop - 6} textAnchor="middle" fill="#e5e5e5" fontSize="11" fontFamily="var(--font-mono)">
              {fmt(c.val)}
            </text>
            <text x={cx} y={pad.t + innerH + 16} textAnchor="middle" fill="#a1a1aa" fontSize="11">
              {c.label}
            </text>
          </g>
        )
      })}
    </svg>
  )
}

/* Net PnL vs entry slippage — break-even (zero) point marked. */
function SlippageChart({ row, qty }) {
  const slipMove = row.buyAt + row.sellAt
  const netAt = (s) => row.diff - s * slipMove - row.fees
  const beS = slipMove > 0 ? (row.diff - row.fees) / slipMove : 0
  const maxS = beS > 0 ? beS * 1.6 : 0.02
  const N = 28
  const pts = Array.from({ length: N + 1 }, (_, i) => {
    const s = (maxS * i) / N
    return { s, pnl: netAt(s) * qty }
  })
  const W = 520
  const H = 210
  const pad = { l: 56, r: 16, t: 20, b: 40 }
  const innerW = W - pad.l - pad.r
  const innerH = H - pad.t - pad.b
  const ys = pts.map((p) => p.pnl)
  const hi = Math.max(0, ...ys)
  const lo = Math.min(0, ...ys)
  const span = hi - lo || 1
  const xOf = (s) => pad.l + (s / maxS) * innerW
  const yOf = (v) => pad.t + innerH * (1 - (v - lo) / span)
  const path = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${xOf(p.s).toFixed(2)},${yOf(p.pnl).toFixed(2)}`).join(' ')
  const beInRange = beS > 0 && beS <= maxS

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full">
      {[hi, lo].map((v, i) => (
        <g key={i}>
          <line x1={pad.l} x2={W - pad.r} y1={yOf(v)} y2={yOf(v)} stroke="rgba(148,163,184,0.10)" strokeWidth="1" />
          <text x={pad.l - 8} y={yOf(v) + 3} textAnchor="end" fill="#71717a" fontSize="10" fontFamily="var(--font-mono)">
            {fmt(v)}
          </text>
        </g>
      ))}
      <line x1={pad.l} x2={W - pad.r} y1={yOf(0)} y2={yOf(0)} stroke="#3a4552" strokeWidth="1.2" strokeDasharray="4 4" />
      <path d={path} fill="none" stroke={beInRange ? '#05df72' : '#fb2c36'} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
      {beInRange && (
        <g>
          <line x1={xOf(beS)} x2={xOf(beS)} y1={pad.t} y2={pad.t + innerH} stroke="rgba(5,223,114,0.32)" strokeWidth="1" strokeDasharray="3 3" />
          <circle cx={xOf(beS)} cy={yOf(0)} r="3.5" fill="#05df72" />
          <text x={xOf(beS)} y={pad.t - 6} textAnchor="middle" fill="#05df72" fontSize="10" fontFamily="var(--font-mono)">
            {`${(beS * 100).toFixed(2)}%`}
          </text>
        </g>
      )}
      <text x={pad.l} y={pad.t + innerH + 16} fill="#a1a1aa" fontSize="11">0%</text>
      <text x={pad.l + innerW} y={pad.t + innerH + 16} textAnchor="end" fill="#a1a1aa" fontSize="11">
        {`slippage ${(maxS * 100).toFixed(2)}%`}
      </text>
    </svg>
  )
}

/* Trade graph — expiry payoff: underlying price at expiry vs PnL.
   Dono legs ek hi contract ki long/short hain, isliye combined line flat rehti hai
   (= locked net edge); kinked lines single-leg (leg risk) exposure dikhati hain.
   Advanced: hover crosshair + tooltip, $ / % of capital toggle, expiry-price table. */
function PayoffChart({ row, qty, spot }) {
  const [unit, setUnit] = useState('usd')
  const [hover, setHover] = useState(null)

  const K = row.strike
  const call = row.cp === 'C'
  const intrinsic = (s) => (call ? Math.max(0, s - K) : Math.max(0, K - s))
  const longPnl = (s) => (intrinsic(s) - row.buyAt - row.buyFee) * qty
  const shortPnl = (s) => (row.sellAt - intrinsic(s) - row.sellFee) * qty
  const netPnl = () => row.net * qty

  const capital = row.buyAt * qty
  const inPct = unit === 'pct'
  const toDisp = (v) => (inPct ? (capital ? (v / capital) * 100 : 0) : v)
  const dispFmt = (v) => (inPct ? `${v.toFixed(2)}%` : fmt(v))

  const base = spot || row.buySpot || K
  const lo = base * 0.7
  const hi = base * 1.3
  const N = 64
  const xs = Array.from({ length: N + 1 }, (_, i) => lo + ((hi - lo) * i) / N)
  const series = [
    { key: 'long', short: 'Long', label: `Long · ${row.buyOn}`, color: '#05df72', f: longPnl },
    { key: 'short', short: 'Short', label: `Short · ${row.sellOn}`, color: '#fb2c36', f: shortPnl, dash: '4 4' },
    { key: 'net', short: 'Net', label: 'Net · both legs', color: '#e7e9ee', f: netPnl, bold: true },
  ]

  const W = 900
  const H = 320
  const pad = { l: 76, r: 26, t: 26, b: 46 }
  const innerW = W - pad.l - pad.r
  const innerH = H - pad.t - pad.b

  const vals = [...series.flatMap((s) => xs.map((x) => toDisp(s.f(x)))), toDisp(0)]
  const rawHi = Math.max(...vals)
  const rawLo = Math.min(...vals)
  const sp = (rawHi - rawLo) || Math.abs(rawHi) * 0.01 || 1
  const yTop = rawHi + sp * 0.1
  const yBot = rawLo - sp * 0.1
  const xOf = (x) => pad.l + ((x - lo) / (hi - lo)) * innerW
  const yOfDisp = (v) => pad.t + innerH * (1 - (v - yBot) / (yTop - yBot || 1))
  const yOf = (v) => yOfDisp(toDisp(v))
  const pathOf = (f) =>
    xs.map((x, i) => `${i ? 'L' : 'M'}${xOf(x).toFixed(1)},${yOf(f(x)).toFixed(1)}`).join(' ')
  const yTicks = Array.from({ length: 5 }, (_, i) => yBot + ((yTop - yBot) * i) / 4)
  const xTicks = Array.from({ length: 5 }, (_, i) => lo + ((hi - lo) * i) / 4)
  const inRange = (v) => v >= lo && v <= hi
  const colW = innerW / xs.length
  const hx = hover != null ? xs[hover] : null

  const locked = netPnl()
  const beLong = call ? K + row.buyAt + row.buyFee : K - (row.buyAt + row.buyFee)
  const scenario = [...new Set([base * 0.9, base, base * 1.1, K].map((v) => Math.round(v)))].sort(
    (a, b) => a - b,
  )

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-neutral-400">
          {series.map((s) => (
            <span key={s.key} className="inline-flex items-center gap-1.5">
              <span className="h-0.5 w-4 rounded-full" style={{ backgroundColor: s.color }} />
              {s.label}
            </span>
          ))}
        </div>
        <div className="flex rounded-md border border-line bg-black/40 p-0.5">
          {[
            { v: 'usd', label: 'PnL $' },
            { v: 'pct', label: '% of capital' },
          ].map((o) => (
            <button
              key={o.v}
              type="button"
              onClick={() => setUnit(o.v)}
              className={`rounded px-2 py-0.5 text-[11px] font-medium transition ${
                unit === o.v ? 'bg-signal/15 text-signal' : 'text-neutral-400 hover:text-white'
              }`}
            >
              {o.label}
            </button>
          ))}
        </div>
      </div>

      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" onMouseLeave={() => setHover(null)}>
        {yTicks.map((t, i) => (
          <g key={`y${i}`}>
            <line x1={pad.l} x2={W - pad.r} y1={yOfDisp(t)} y2={yOfDisp(t)} stroke="rgba(148,163,184,0.10)" strokeWidth="1" />
            <text x={pad.l - 9} y={yOfDisp(t) + 3.5} textAnchor="end" fill="#71717a" fontSize="11" fontFamily="var(--font-mono)">
              {dispFmt(t)}
            </text>
          </g>
        ))}
        {xTicks.map((v, i) => (
          <g key={`x${i}`}>
            <line x1={xOf(v)} x2={xOf(v)} y1={pad.t} y2={pad.t + innerH} stroke="rgba(148,163,184,0.07)" strokeWidth="1" />
            <text x={xOf(v)} y={pad.t + innerH + 16} textAnchor="middle" fill="#71717a" fontSize="10.5" fontFamily="var(--font-mono)">
              {Math.round(v).toLocaleString()}
            </text>
          </g>
        ))}

        {/* locked net edge band (expiry par spot se independent) */}
        <rect
          x={pad.l}
          y={Math.min(yOf(0), yOf(locked))}
          width={innerW}
          height={Math.max(1.5, Math.abs(yOf(locked) - yOf(0)))}
          fill={locked >= 0 ? 'rgba(5,223,114,0.13)' : 'rgba(251,44,54,0.13)'}
        />
        <line x1={pad.l} x2={W - pad.r} y1={yOf(0)} y2={yOf(0)} stroke="#3a4552" strokeWidth="1.2" />

        {inRange(K) && (
          <g>
            <line x1={xOf(K)} x2={xOf(K)} y1={pad.t} y2={pad.t + innerH} stroke="rgba(148,163,184,0.34)" strokeWidth="1" strokeDasharray="3 3" />
            <text x={xOf(K)} y={pad.t + 10} textAnchor="middle" fill="#a1a1aa" fontSize="10.5" fontFamily="var(--font-mono)">
              {`K ${K.toLocaleString()}`}
            </text>
          </g>
        )}
        {inRange(base) && (
          <g>
            <line x1={xOf(base)} x2={xOf(base)} y1={pad.t} y2={pad.t + innerH} stroke="rgba(5,223,114,0.42)" strokeWidth="1" />
            <text x={xOf(base)} y={pad.t + 23} textAnchor="middle" fill="#05df72" fontSize="10.5" fontFamily="var(--font-mono)">
              {`spot ${Math.round(base).toLocaleString()}`}
            </text>
          </g>
        )}

        {series.map((s) => (
          <path
            key={s.key}
            d={pathOf(s.f)}
            fill="none"
            stroke={s.color}
            strokeWidth={s.bold ? 2.4 : 1.6}
            strokeDasharray={s.dash}
            strokeLinejoin="round"
            strokeLinecap="round"
            opacity={s.bold ? 1 : 0.85}
          />
        ))}
        <text x={pad.l} y={pad.t - 9} fill="#71717a" fontSize="11">PnL {inPct ? '%' : '$'}</text>
        <text x={W - pad.r} y={pad.t - 9} textAnchor="end" fill="#71717a" fontSize="11">price at expiry</text>

        {/* hover crosshair + tooltip */}
        {hx != null && (
          <g pointerEvents="none">
            <line x1={xOf(hx)} x2={xOf(hx)} y1={pad.t} y2={pad.t + innerH} stroke="rgba(231,233,238,0.35)" strokeWidth="1" strokeDasharray="3 3" />
            {series.map((s) => (
              <circle key={s.key} cx={xOf(hx)} cy={yOf(s.f(hx))} r="3" fill={s.color} />
            ))}
          </g>
        )}
        {hx != null &&
          (() => {
            const tipW = 188
            const rows = series.length + 1
            const tipH = 16 + rows * 16
            const cx = xOf(hx)
            const bx = cx + 14 + tipW > W - 6 ? cx - 14 - tipW : cx + 14
            const by = pad.t + 8
            const move = base ? ((hx - base) / base) * 100 : 0
            return (
              <g pointerEvents="none">
                <rect x={bx} y={by} width={tipW} height={tipH} rx="6" fill="#0b0e12" stroke="#1b2129" />
                <text x={bx + 10} y={by + 14} fill="#e7e9ee" fontSize="10.5" fontFamily="var(--font-mono)">
                  {`$${Math.round(hx).toLocaleString()}  ${move >= 0 ? '+' : ''}${move.toFixed(1)}%`}
                </text>
                {series.map((s, i) => (
                  <g key={s.key}>
                    <circle cx={bx + 14} cy={by + 32 + i * 16 - 3.5} r="2.5" fill={s.color} />
                    <text x={bx + 24} y={by + 32 + i * 16} fill="#a1a1aa" fontSize="10.5">{s.short}</text>
                    <text x={bx + tipW - 10} y={by + 32 + i * 16} textAnchor="end" fill="#e7e9ee" fontSize="10.5" fontFamily="var(--font-mono)">
                      {dispFmt(toDisp(s.f(hx)))}
                    </text>
                  </g>
                ))}
              </g>
            )
          })()}

        {/* hover capture columns */}
        {xs.map((x, i) => (
          <rect
            key={`h${i}`}
            x={xOf(x) - colW / 2}
            y={pad.t}
            width={colW}
            height={innerH}
            fill="transparent"
            onMouseEnter={() => setHover(i)}
          />
        ))}
      </svg>

      <div className="mt-1 flex flex-wrap items-center gap-x-5 gap-y-1 text-[11px] text-neutral-500">
        <span>
          Locked (both legs): <span className={`font-mono ${locked >= 0 ? 'text-signal' : 'text-loss'}`}>{dispFmt(toDisp(locked))}</span>
        </span>
        <span>Capital: <span className="font-mono text-neutral-300">{`$${fmt(capital)}`}</span></span>
        <span>Long-leg breakeven: <span className="font-mono text-neutral-300">{`$${fmt(beLong)}`}</span></span>
      </div>

      <div className="mt-2 overflow-hidden rounded-lg border border-line/70">
        <table className="w-full text-[12px]">
          <thead className="bg-white/3 text-neutral-400">
            <tr>
              <th className="px-2.5 py-1.5 text-left font-semibold uppercase tracking-wider">Expiry price</th>
              {series.map((s) => (
                <th key={s.key} className="px-2.5 py-1.5 text-right font-semibold uppercase tracking-wider">
                  {s.short}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="font-mono tabular-nums">
            {scenario.map((p) => (
              <tr key={p} className="border-t border-line/60">
                <td className="px-2.5 py-1.5 text-neutral-300">
                  {`$${p.toLocaleString()}${p === Math.round(K) ? '  (K)' : ''}`}
                </td>
                {series.map((s) => {
                  const v = toDisp(s.f(p))
                  return (
                    <td
                      key={s.key}
                      className={`px-2.5 py-1.5 text-right ${
                        v > 0 ? 'text-signal' : v < 0 ? 'text-loss' : 'text-neutral-300'
                      }`}
                    >
                      {dispFmt(v)}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

/* Trend graph — session samples se (data polling ke saath build hota hai).
   Time-based x-axis, hover crosshair + tooltip, right side par latest values. */
function TrendChart({ samples, series, includeZero = true, height = 250, emptyHint }) {
  const [hover, setHover] = useState(null)

  if (!samples || samples.length < 2) {
    return (
      <div
        className="grid place-items-center rounded-lg border border-dashed border-line px-4 text-center text-[12px] text-neutral-500"
        style={{ height }}
      >
        {emptyHint ?? 'Building trend — samples are collected while polling…'}
      </div>
    )
  }

  const W = 900
  const H = height
  const pad = { l: 76, r: 78, t: 20, b: 40 }
  const innerW = W - pad.l - pad.r
  const innerH = H - pad.t - pad.b

  const t0 = samples[0].t
  const t1 = samples[samples.length - 1].t
  const spanT = t1 - t0 || 1
  const vals = samples.flatMap((s) => series.map((x) => s[x.key]).filter((v) => v != null))
  const rawHi = Math.max(...vals)
  const rawLo = Math.min(...vals)
  const hi0 = includeZero ? Math.max(rawHi, 0) : rawHi
  const lo0 = includeZero ? Math.min(rawLo, 0) : rawLo
  const sp = (hi0 - lo0) || Math.abs(hi0) * 0.01 || 1
  const yTop = hi0 + sp * 0.12
  const yBot = lo0 - sp * 0.12
  const xOf = (t) => pad.l + ((t - t0) / spanT) * innerW
  const yOf = (v) => pad.t + innerH * (1 - (v - yBot) / (yTop - yBot || 1))
  const linePath = (k) => {
    let d = ''
    let open = false
    for (const s of samples) {
      const v = s[k]
      if (v == null) {
        open = false
        continue
      }
      d += `${open ? 'L' : 'M'}${xOf(s.t).toFixed(1)},${yOf(v).toFixed(1)}`
      open = true
    }
    return d
  }
  const yTicks = Array.from({ length: 5 }, (_, i) => yBot + ((yTop - yBot) * i) / 4)
  const colW = innerW / (samples.length - 1 || 1)
  const h = hover != null ? samples[hover] : null

  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" onMouseLeave={() => setHover(null)}>
        {yTicks.map((t, i) => (
          <g key={`y${i}`}>
            <line x1={pad.l} x2={W - pad.r} y1={yOf(t)} y2={yOf(t)} stroke="rgba(148,163,184,0.10)" strokeWidth="1" />
            <text x={pad.l - 9} y={yOf(t) + 3.5} textAnchor="end" fill="#71717a" fontSize="11" fontFamily="var(--font-mono)">
              {fmt(t)}
            </text>
          </g>
        ))}
        {includeZero && <line x1={pad.l} x2={W - pad.r} y1={yOf(0)} y2={yOf(0)} stroke="#3a4552" strokeWidth="1.2" />}

        {series.map((s) => (
          <path
            key={s.key}
            d={linePath(s.key)}
            fill="none"
            stroke={s.color}
            strokeWidth="1.8"
            strokeDasharray={s.dash}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        ))}

        {/* latest value markers + labels */}
        {series.map((s) => {
          const last = [...samples].reverse().find((x) => x[s.key] != null)
          if (!last) return null
          return (
            <g key={`l${s.key}`}>
              <circle cx={xOf(last.t)} cy={yOf(last[s.key])} r="3" fill={s.color} />
              <text
                x={xOf(last.t) + 7}
                y={yOf(last[s.key]) + 3.5}
                fill={s.color}
                fontSize="11"
                fontFamily="var(--font-mono)"
              >
                {fmt(last[s.key])}
              </text>
            </g>
          )
        })}

        {h && (
          <g pointerEvents="none">
            <line x1={xOf(h.t)} x2={xOf(h.t)} y1={pad.t} y2={pad.t + innerH} stroke="rgba(231,233,238,0.35)" strokeWidth="1" strokeDasharray="3 3" />
            {series.map((s) =>
              h[s.key] == null ? null : (
                <circle key={s.key} cx={xOf(h.t)} cy={yOf(h[s.key])} r="3" fill={s.color} />
              ),
            )}
          </g>
        )}

        <text x={pad.l} y={pad.t + innerH + 18} fill="#71717a" fontSize="10.5" fontFamily="var(--font-mono)">
          {clockOf(t0)}
        </text>
        <text x={pad.l + innerW} y={pad.t + innerH + 18} textAnchor="end" fill="#71717a" fontSize="10.5" fontFamily="var(--font-mono)">
          {clockOf(t1)}
        </text>

        {h &&
          (() => {
            const tipW = 196
            const tipH = 16 + (series.length + 1) * 16
            const cx = xOf(h.t)
            const bx = cx + 14 + tipW > W - 6 ? cx - 14 - tipW : cx + 14
            const by = pad.t + 6
            return (
              <g pointerEvents="none">
                <rect x={bx} y={by} width={tipW} height={tipH} rx="6" fill="#0b0e12" stroke="#1b2129" />
                <text x={bx + 10} y={by + 14} fill="#a1a1aa" fontSize="10.5" fontFamily="var(--font-mono)">
                  {clockOf(h.t)}
                </text>
                {series.map((s, i) => (
                  <g key={s.key}>
                    <circle cx={bx + 14} cy={by + 32 + i * 16 - 3.5} r="2.5" fill={s.color} />
                    <text x={bx + 24} y={by + 32 + i * 16} fill="#a1a1aa" fontSize="10.5">{s.label}</text>
                    <text x={bx + tipW - 10} y={by + 32 + i * 16} textAnchor="end" fill="#e7e9ee" fontSize="10.5" fontFamily="var(--font-mono)">
                      {h[s.key] == null ? '–' : fmt(h[s.key])}
                    </text>
                  </g>
                ))}
              </g>
            )
          })()}

        {samples.map((s, i) => (
          <rect
            key={s.t}
            x={xOf(s.t) - colW / 2}
            y={pad.t}
            width={colW}
            height={innerH}
            fill="transparent"
            onMouseEnter={() => setHover(i)}
          />
        ))}
      </svg>
    </div>
  )
}

/* Detail view — alag page (hash route), modal nahi. */
function ArbDetailPage({ row, filters, loading, liveSpot, edgeHistory = {}, onBack }) {
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onBack()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onBack])

  const prof = row ? row.net > 0 : false
  const buyQ = row ? (row.buyOn === 'Delta' ? row.delta : row.bybit) : null
  const sellQ = row ? (row.sellOn === 'Delta' ? row.delta : row.bybit) : null
  const beS =
    row && row.buyAt + row.sellAt > 0 ? (row.diff - row.fees) / (row.buyAt + row.sellAt) : 0

  // Session edge-trend samples for this contract (collected over time).
  const edgeSamples = row ? edgeHistory[rowKeyOf(row)] ?? [] : []
  const edgeStat = seriesStats(edgeSamples, 'net')
  const edgeDelta = edgeStat ? edgeStat.last - edgeStat.first : null

  const header = (
    <header className="sticky top-0 z-40 flex h-14 items-center gap-3 border-b border-line bg-[#080a0d]/90 px-4 backdrop-blur-xl">
      <button
        type="button"
        onClick={onBack}
        title="Back to terminal (Esc)"
        className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-line bg-panel px-2.5 text-[13px] font-medium text-neutral-300 transition hover:border-white/15 hover:text-white"
      >
        <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M15 6l-6 6 6 6" />
        </svg>
        Terminal
      </button>

      {row ? (
        <>
          <span className="mx-0.5 hidden h-6 w-px bg-line sm:block" />
          <AssetIcon asset={row.asset} />
          <div className="min-w-0 leading-none">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[14px] font-semibold text-white">{row.asset}</span>
              <span className="text-[12px] text-neutral-400">· {row.expiry} · {row.strike.toLocaleString()}</span>
              <span className={`text-[12px] font-semibold ${row.cp === 'P' ? 'text-loss' : 'text-signal'}`}>
                {row.cp === 'P' ? 'PUT' : 'CALL'}
              </span>
            </div>
            <div className="mt-1 flex items-center gap-2 text-[12px] text-neutral-400">
              <VenueTag venue={row.buyOn} tone="buy" />
              <span className="text-neutral-500">→</span>
              <VenueTag venue={row.sellOn} tone="sell" />
            </div>
          </div>

          <div className="ml-auto flex items-center gap-4 text-right">
            <div>
              <div className="text-[10px] uppercase tracking-[0.16em] text-neutral-500">Net / coin</div>
              <div className={`font-mono text-[15px] font-semibold tabular-nums ${row.net > 0 ? 'text-signal' : row.net < 0 ? 'text-loss' : 'text-neutral-200'}`}>
                ${fmt(row.net)}
              </div>
            </div>
            <div className="hidden sm:block">
              <div className="text-[10px] uppercase tracking-[0.16em] text-neutral-500">PnL · {filters.qty}c</div>
              <div className={`font-mono text-[15px] font-semibold tabular-nums ${row.pnl > 0 ? 'text-signal' : row.pnl < 0 ? 'text-loss' : 'text-neutral-200'}`}>
                ${fmt(row.pnl)}
              </div>
            </div>
            {liveSpot != null && (
              <div className="hidden lg:block">
                <div className="text-[10px] uppercase tracking-[0.16em] text-neutral-500">Spot</div>
                <LivePrice value={liveSpot} />
              </div>
            )}
          </div>
        </>
      ) : (
        <span className="text-[13px] text-neutral-400">
          {loading ? 'Fetching data from both exchanges…' : 'Contract not found'}
        </span>
      )}
    </header>
  )

  if (!row) {
    return (
      <div className="relative min-h-screen bg-[#06080a] text-neutral-300">
        <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(65%_55%_at_78%_-8%,rgba(5,223,114,0.07),transparent_62%)]" />
        <div className="relative">
          {header}
          <div className="mx-auto max-w-3xl p-4">
            <div className="rounded-xl border border-line bg-panel p-5 text-[13px] text-neutral-300">
              {loading
                ? 'Loading feeds…'
                : 'This contract no longer matches on both venues — quotes are missing or the contract has expired.'}
              <button
                type="button"
                onClick={onBack}
                className="mt-4 inline-flex h-8 items-center rounded-md border border-line bg-black/40 px-3 text-[13px] font-medium text-neutral-300 transition hover:border-white/15 hover:text-white"
              >
                Back to terminal
              </button>
            </div>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="relative min-h-screen bg-[#06080a] text-neutral-300">
      <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(65%_55%_at_78%_-8%,rgba(5,223,114,0.07),transparent_62%)]" />

      <div className="relative">
        {header}

        <div className="mx-auto max-w-6xl space-y-4 p-4 pb-10">
          {/* trade summary */}
          <section className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-lg border border-line bg-panel/70 px-4 py-3">
            <span className="text-[11px] font-semibold uppercase tracking-[0.18em] text-neutral-400">Trade</span>
            <span className="font-mono text-[13px] text-neutral-100">
              Buy {filters.qty} {row.asset} {row.strike.toLocaleString()} {row.cp === 'P' ? 'Put' : 'Call'} on {row.buyOn} @ ${fmt(row.buyAt)}
            </span>
            <span className="font-mono text-[13px] text-neutral-100">
              Sell on {row.sellOn} @ ${fmt(row.sellAt)}
            </span>
            <span className="ml-auto font-mono text-[12px] text-neutral-400">
              spread ${fmt(row.diff)} · {pctFmt(row.pct)}
            </span>
          </section>

          <div className="grid gap-3 sm:grid-cols-2">
            <LegCard title="Buy leg" venue={row.buyOn} price={row.buyAt} fee={row.buyFee} bid={buyQ.bid} ask={buyQ.ask} spot={row.buySpot} tone="buy" />
            <LegCard title="Sell leg" venue={row.sellOn} price={row.sellAt} fee={row.sellFee} bid={sellQ.bid} ask={sellQ.ask} spot={row.sellSpot} tone="sell" />
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
            <DetailStat label="Gross diff" value={`$${fmt(row.diff)}`} tone={prof ? 'up' : 'flat'} />
            <DetailStat label="Total fees" value={`$${fmt(row.fees)}`} tone="warn" />
            <DetailStat label="Net edge / coin" value={`$${fmt(row.net)}`} tone={row.net > 0 ? 'up' : row.net < 0 ? 'down' : 'flat'} />
            <DetailStat label="Diff %" value={pctFmt(row.pct)} tone={prof ? 'up' : 'flat'} />
            <DetailStat label="Capital" value={`$${fmt(row.capital)}`} hint={`@ ${filters.qty} coin`} />
            <DetailStat label="PnL" value={`$${fmt(row.pnl)}`} tone={row.pnl > 0 ? 'up' : row.pnl < 0 ? 'down' : 'flat'} />
          </div>

          {/* trade graph — expiry payoff */}
          <div className="rounded-xl border border-line bg-panel2/60 p-4">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-[0.18em] text-neutral-400">
                Trade graph · expiry payoff
              </span>
              <span className="font-mono text-[11px] text-neutral-500">{`qty ${filters.qty} coin`}</span>
            </div>
            <PayoffChart row={row} qty={filters.qty} spot={liveSpot ?? row.buySpot} />
            <p className="mt-2 text-[11px] leading-relaxed text-neutral-500">
              {'Both legs (long + short on the same contract) make the payoff flat at expiry — the white line shows the locked net edge $' +
                fmt(row.net) +
                '/coin. The green/red kinked lines are single-leg exposure (the risk if one leg fails to fill).'}
            </p>
          </div>

          {/* trend graph — session samples collected over time */}
          <div className="rounded-xl border border-line bg-panel2/60 p-4">
            <div className="mb-2 flex items-center justify-between gap-3">
              <span className="text-[11px] font-semibold uppercase tracking-[0.18em] text-neutral-400">
                Edge trend · session
              </span>
              <span className="font-mono text-[11px] text-neutral-500">
                {windowLabel(edgeSamples)} · {edgeSamples.length} pts
                {edgeDelta != null && (
                  <span className={edgeDelta > 0 ? 'text-signal' : edgeDelta < 0 ? 'text-loss' : 'text-neutral-500'}>
                    {`  Δ ${edgeDelta >= 0 ? '+' : ''}${fmt(edgeDelta)}`}
                  </span>
                )}
              </span>
            </div>
            <TrendChart
              samples={edgeSamples}
              includeZero
              height={230}
              emptyHint="Building edge trend — samples are collected on every options refresh (5s)…"
              series={[
                { key: 'net', label: 'Net edge / coin', color: '#05df72' },
                { key: 'diff', label: 'Gross diff', color: '#7c8aa0' },
              ]}
            />
            <p className="mt-2 text-[11px] leading-relaxed text-neutral-500">
              This contract's net edge and gross diff are recorded on every options snapshot — a falling line means the edge is decaying or quotes are tightening.
            </p>
          </div>

          <div className="grid gap-3 xl:grid-cols-2">
            <div className="rounded-xl border border-line bg-panel2/60 p-4">
              <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-neutral-400">
                Edge breakdown · gross → fees → net
              </div>
              <EdgeWaterfall row={row} />
            </div>

            <div className="rounded-xl border border-line bg-panel2/60 p-4">
              <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-neutral-400">
                Slippage tolerance · PnL vs fill slippage
              </div>
              <SlippageChart row={row} qty={filters.qty} />
              <p className="mt-1 text-[11px] leading-relaxed text-neutral-500">
                Fees are assumed constant. Edge stays positive up to {`${(Math.max(0, beS) * 100).toFixed(2)}%`} slippage.
              </p>
            </div>
          </div>

          <div className="overflow-hidden rounded-xl border border-line">
            <table className="w-full text-[12px]">
              <thead className="bg-white/3 text-neutral-400">
                <tr>
                  {['Venue', 'Bid', 'Ask', 'IV', 'Spot'].map((h) => (
                    <th key={h} className="px-3 py-2 text-left font-semibold uppercase tracking-wider">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="font-mono tabular-nums">
                {[
                  { name: 'Delta', q: row.delta },
                  { name: 'Bybit', q: row.bybit },
                ].map(({ name, q }) => (
                  <tr key={name} className="border-t border-line/60">
                    <td className="px-3 py-2"><VenueTag venue={name} /></td>
                    <td className="px-3 py-2 text-neutral-300">{fmt(q.bid)}</td>
                    <td className="px-3 py-2 text-neutral-100">{fmt(q.ask)}</td>
                    <td className="px-3 py-2 text-neutral-300">{q.iv == null ? '–' : `${(q.iv * 100).toFixed(1)}%`}</td>
                    <td className="px-3 py-2 text-neutral-300">{fmt(q.spot)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 text-[12px] text-neutral-400">
            <span>
              Cross-venue spreads are indicative · verify depth, settlement and contract size before trading.
            </span>
            <button
              type="button"
              onClick={onBack}
              className="inline-flex h-8 items-center rounded-md border border-line bg-panel px-3 font-medium text-neutral-300 transition hover:border-white/15 hover:text-white"
            >
              ← Back to terminal
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

/* ----------------------------- terminal ----------------------------- */

/* Live price number — har tick par chhota green/red flash (uptick/downtick). */
function LivePrice({ value }) {
  const prevRef = useRef(null)
  const idRef = useRef(0)
  const [flash, setFlash] = useState(null)

  useEffect(() => {
    if (value == null) return
    const prev = prevRef.current
    prevRef.current = value
    if (prev == null || value === prev) return
    idRef.current += 1
    setFlash({ dir: value > prev ? 'up' : 'down', id: idRef.current })
  }, [value])

  return (
    <span
      key={flash?.id ?? 0}
      className={`rounded-sm px-1 font-mono text-[13px] font-semibold tabular-nums text-neutral-100 ${
        flash ? (flash.dir === 'up' ? 'flash-up' : 'flash-down') : ''
      }`}
    >
      {value == null ? '–' : `$${value.toLocaleString('en-US', { maximumFractionDigits: 2 })}`}
    </span>
  )
}

function ArbitrationTerminal({ user, onSignOut }) {
  const [filters, setFilters] = useState(DEFAULT_FILTERS)
  const [sort, setSort] = useState({ key: 'diff', dir: 'desc' })
  const [intervalSec, setIntervalSec] = useState(DEFAULT_INTERVAL)
  const [paused, setPaused] = useState(false)
  const [feeOpen, setFeeOpen] = useState(false)
  const [countdown, setCountdown] = useState(DEFAULT_INTERVAL)
  const [data, setData] = useState({ delta: {}, bybit: {}, status: {}, updatedAt: null })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  // Filters DB se load hone tak save rok dete hain, warna defaults saved rows ko overwrite kar dete.
  const [hydrated, setHydrated] = useState(false)
  // Live index price per asset (header ticker) — options refresh se alag poll hota hai.
  const [liveSpots, setLiveSpots] = useState({})
  // Session edge-trend samples — reload par reset. Edge = per-contract net/diff.
  const [edgeHistory, setEdgeHistory] = useState({})
  // Manual refresh par cadence timer restart karne ke liye (next auto-fetch poore interval baad ho).
  const [epoch, setEpoch] = useState(0)
  // Route = hash se derive hota hai (#/ = terminal, #/arb/... = detail page).
  const [route, go] = useHashRoute()

  // Request ordering — overlap hone par purana (stale) response naye ko overwrite na kare.
  const reqId = useRef(0)

  const refresh = useCallback(async (silent = false) => {
    const id = ++reqId.current
    if (!silent) setLoading(true)
    try {
      const next = await fetchAll()
      // Sirf latest request data likhta hai (out-of-order responses ignore).
      if (id === reqId.current) {
        setData(next)
        setError('')
      }
    } catch (e) {
      if (id === reqId.current) setError(e?.message || 'Failed to reach exchanges')
    } finally {
      if (!silent) setLoading(false)
    }
  }, [])

  // Manual refresh: turant fetch + countdown/cadence reset (next auto-fetch poore interval baad).
  const manualRefresh = useCallback(() => {
    setEpoch((e) => e + 1)
    setCountdown(intervalSec)
    refresh()
  }, [intervalSec, refresh])

  useEffect(() => {
    refresh()
  }, [refresh])

  // Header ticker ke liye live spot — halka feed, har ~2s par, pause se independent.
  useEffect(() => {
    let alive = true
    let timer
    const tick = async () => {
      try {
        const s = await fetchSpots()
        if (alive) setLiveSpots(s)
      } catch {
        /* network hiccup — purani value hi rehne do */
      }
      if (alive) timer = setTimeout(tick, SPOT_INTERVAL_MS)
    }
    tick()
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [])

  // Interval badalne ya resume hone par countdown ko poora reset karo.
  useEffect(() => {
    if (!paused) setCountdown(intervalSec)
  }, [intervalSec, paused])

  // Data refresh — fixed cadence: har intervalSec seconds me exactly ek fetch.
  // (Pehle refresh countdown ke andar trigger hota tha — state updater me side effect
  //  hone se StrictMode me double-fire aur desync ho jata tha, isliye alag timer.)
  // `epoch` dep: manual refresh ya interval change par timer poora restart hota hai,
  // taaki "next Ns" countdown aur actual auto-fetch hamesha aligned rahein.
  useEffect(() => {
    if (paused) return
    setCountdown(intervalSec)
    const id = setInterval(() => {
      setCountdown(intervalSec)
      refresh(true)
    }, intervalSec * 1000)
    return () => clearInterval(id)
  }, [paused, intervalSec, refresh, epoch])

  // Sirf countdown display ke liye ticker (refresh se independent rehta hai).
  useEffect(() => {
    if (paused) return
    const id = setInterval(() => setCountdown((c) => (c > 0 ? c - 1 : 0)), 1000)
    return () => clearInterval(id)
  }, [paused])

  // Saved filters load karo (per user), phir hi save enable hota hai.
  useEffect(() => {
    let alive = true
    const uid = user?.id
    if (!uid) {
      setHydrated(true)
      return
    }
    loadUserFilters(uid).then((saved) => {
      if (!alive) return
      if (saved) setFilters(filtersMerge(saved))
      setHydrated(true)
    })
    return () => {
      alive = false
    }
  }, [user?.id])

  // Har filter change par DB me auto-save (debounced, taaki typing spam na kare).
  useEffect(() => {
    if (!hydrated || !user?.id) return
    const t = setTimeout(() => saveUserFilters(user.id, filters), 600)
    return () => clearTimeout(t)
  }, [filters, hydrated, user?.id])

  // Latest filters ka ref — page reload ya logout ke time pending change bhi turant save ho jaye.
  const filtersRef = useRef(filters)
  useEffect(() => {
    filtersRef.current = filters
  }, [filters])

  useEffect(() => {
    if (!hydrated || !user?.id) return
    const flush = () => saveUserFilters(user.id, filtersRef.current)
    window.addEventListener('pagehide', flush)
    return () => {
      window.removeEventListener('pagehide', flush)
      flush()
    }
  }, [hydrated, user?.id])

  const setFilter = (key, value) => setFilters((f) => ({ ...f, [key]: value }))
  const setFee = (venue, key, value) =>
    setFilters((f) => ({ ...f, [venue]: { ...f[venue], [key]: value } }))
  const resetFilters = () => setFilters(DEFAULT_FILTERS)

  const allRows = useMemo(() => buildRows(data.delta, data.bybit), [data])

  const expiryOptions = useMemo(
    () => [...new Set(allRows.map((r) => r.expiry))].sort(),
    [allRows],
  )

  useEffect(() => {
    // expiryOptions khaali hone par (data load se pehle) saved expiry ko reset nahi karte.
    if (
      expiryOptions.length &&
      filters.expiry !== 'ALL' &&
      !expiryOptions.includes(filters.expiry)
    ) {
      setFilters((f) => ({ ...f, expiry: 'ALL' }))
    }
  }, [expiryOptions, filters.expiry])

  const rows = useMemo(() => evaluate(allRows, filters, sort), [allRows, filters, sort])
  const stats = useMemo(() => computeStats(allRows, rows), [allRows, rows])

  // Detail page ka row lookup — spread/asset filters se independent, warna
  // filter badalte hi khula page "not found" ho jata.
  const browseRows = useMemo(
    () =>
      evaluate(
        allRows,
        {
          ...filters,
          asset: 'ALL',
          expiry: 'ALL',
          type: 'ALL',
          buyOn: 'ALL',
          minDiff: 0,
          minPct: 0,
          maxPct: 0,
          minPrice: 0,
          onlyProfitable: false,
        },
        sort,
      ),
    [allRows, filters, sort],
  )

  const detailRow = useMemo(
    () => (route.type === 'detail' ? browseRows.find((r) => rowKeyOf(r) === route.key) ?? null : null),
    [route, browseRows],
  )

  // Har naye options snapshot par (data.updatedAt badalne par) saare matched contracts ka
  // edge sample jama karo — detail page ka edge trend isi history se banta hai.
  // browseRows jaan-boojh kar dep me nahi (filter change par naya sample nahi chahiye).
  useEffect(() => {
    if (!data.updatedAt || !browseRows.length) return
    const t = Date.now()
    setEdgeHistory((prev) => {
      let next = prev
      for (const r of browseRows) {
        next = pushCapped(next, rowKeyOf(r), { t, net: r.net, diff: r.diff, pnl: r.pnl }, EDGE_HISTORY_MAX)
      }
      return next
    })
  }, [data.updatedAt]) // eslint-disable-line react-hooks/exhaustive-deps

  // Header ticker price: live feed se, na mile to options-derived spot se.
  const spots = useMemo(() => {
    const m = {}
    for (const a of ASSETS) {
      const live = liveSpots[a]
      const p = live?.bybit ?? live?.delta ?? null
      if (p) m[a] = p
    }
    for (const r of allRows) {
      if (!m[r.asset]) {
        const s = r.bybit.spot || r.delta.spot
        if (s) m[r.asset] = s
      }
    }
    return m
  }, [liveSpots, allRows])

  const toggleSort = (key) =>
    setSort((s) =>
      s.key === key ? { key, dir: s.dir === 'desc' ? 'asc' : 'desc' } : { key, dir: 'desc' },
    )

  const statusEntries = Object.entries(data.status)
  const hasData = allRows.length > 0
  const health = error ? 'error' : paused ? 'paused' : loading ? 'loading' : 'live'
  const healthLabel =
    health === 'live' ? 'Live' : health === 'paused' ? 'Paused' : health === 'error' ? 'Error' : 'Connecting'

  const backToTerminal = useCallback(() => go(null), [go])

  // Detail route par alag page render hota hai — feeds background me poll hote rehte hain.
  if (route.type === 'detail') {
    return (
      <ArbDetailPage
        row={detailRow}
        filters={filters}
        loading={loading}
        liveSpot={spots[route.key.split('|')[0]] ?? null}
        edgeHistory={edgeHistory}
        onBack={backToTerminal}
      />
    )
  }

  return (
    <div className="relative min-h-screen bg-[#06080a] text-neutral-300">
      <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(65%_55%_at_78%_-8%,rgba(5,223,114,0.07),transparent_62%)]" />

      <div className="relative flex min-h-screen flex-col">
        {/* ---------------------------- top bar ---------------------------- */}
        <header className="sticky top-0 z-40 flex h-14 items-center gap-4 border-b border-line bg-[#080a0d]/90 px-4 backdrop-blur-xl">
          <div className="flex items-center gap-2.5">
            <span className="grid h-8 w-8 place-items-center rounded-md bg-signal/10 ring-1 ring-signal/30 shadow-[0_0_24px_-8px_rgba(5,223,114,0.7)]">
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="#05df72" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M4 18l5-5 3.5 3.5L20 7" />
                <path d="M15 7h5v5" />
              </svg>
            </span>
            <div className="leading-none">
              <div className="flex items-baseline gap-1.5">
                <span className="text-[13px] font-semibold tracking-tight text-white">ScaleIn</span>
                <span className="text-[10px] font-semibold uppercase tracking-[0.24em] text-signal/70">
                  Terminal
                </span>
              </div>
              <div className="mt-1 text-[11px] uppercase tracking-[0.14em] text-neutral-400">
                Options Arbitrage
              </div>
            </div>
          </div>

          <div className="mx-1 hidden h-6 w-px bg-line md:block" />

          {/* live spot ticker */}
          <div className="hidden items-center gap-5 md:flex">
            {Object.keys(spots).length === 0 && (
              <span className="font-mono text-[12px] text-neutral-400">Bybit × Delta · loading feeds…</span>
            )}
            {Object.entries(spots).map(([a, s]) => (
              <div key={a} className="flex items-center gap-1.5">
                <AssetIcon asset={a} />
                <span className="text-[11px] font-semibold uppercase tracking-widest text-neutral-400">{a}</span>
                <LivePrice value={s} />
              </div>
            ))}
          </div>

          <div className="ml-auto flex items-center gap-2.5">
            <span className="hidden items-center gap-2 rounded-md border border-line bg-panel px-2.5 py-1.5 sm:inline-flex">
              <StatusDot health={health} />
              <span
                className={`text-[12px] font-semibold ${
                  health === 'live'
                    ? 'text-signal'
                    : health === 'paused'
                      ? 'text-amber-400'
                      : health === 'error'
                        ? 'text-loss'
                        : 'text-neutral-400'
                }`}
              >
                {healthLabel}
              </span>
            </span>
            <span className="hidden font-mono text-[12px] text-neutral-400 md:inline">
              {paused ? 'stream halted' : `next ${countdown}s`}
            </span>
            <span className="hidden font-mono text-[12px] text-neutral-400 lg:inline">
              {data.updatedAt ? data.updatedAt.toLocaleTimeString() : '–'}
            </span>
            <IconBtn onClick={() => setPaused((p) => !p)} title={paused ? 'Resume stream' : 'Pause stream'}>
              {paused ? (
                <>
                  <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
                  Resume
                </>
              ) : (
                <>
                  <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="currentColor"><path d="M7 5h4v14H7zM13 5h4v14h-4z" /></svg>
                  Pause
                </>
              )}
            </IconBtn>
            <IconBtn tone="primary" onClick={manualRefresh} disabled={loading} title="Refresh now">
              <svg
                viewBox="0 0 24 24"
                className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M21 12a9 9 0 1 1-2.64-6.36" />
                <path d="M21 4v5h-5" />
              </svg>
              Refresh
            </IconBtn>

            <span className="mx-0.5 hidden h-6 w-px bg-line md:block" />

            <div className="flex items-center gap-2">
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-signal/15 text-[12px] font-semibold uppercase text-signal ring-1 ring-signal/25">
                {(user?.email ?? '?').charAt(0)}
              </span>
              <span className="hidden max-w-40 truncate font-mono text-[12px] text-neutral-400 lg:inline">
                {user?.email}
              </span>
            </div>

            <IconBtn onClick={onSignOut} title="Sign out">
              <svg
                viewBox="0 0 24 24"
                className="h-3.5 w-3.5"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.1"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M15 17l5-5-5-5" />
                <path d="M20 12H9" />
                <path d="M12 19H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h6" />
              </svg>
              Sign out
            </IconBtn>
          </div>
        </header>

        <div className="flex flex-1 flex-col lg:flex-row">
          {/* ---------------------------- filter rail ---------------------------- */}
          <aside className="w-full shrink-0 border-b border-line bg-panel/50 lg:sticky lg:top-14 lg:h-[calc(100vh-3.5rem)] lg:w-67 lg:overflow-y-auto lg:border-b-0 lg:border-r">
            <Rail
              title="Market"
              right={
                <span className="font-mono text-[11px] text-neutral-400">{stats.matched} matched</span>
              }
            >
              <Field label="Asset">
                <Segmented
                  value={filters.asset}
                  onChange={(v) => setFilter('asset', v)}
                  options={[
                    { value: 'ALL', label: 'Both' },
                    ...ASSETS.map((a) => ({ value: a, label: a, icon: <AssetIcon asset={a} /> })),
                  ]}
                />
              </Field>
              <Field label="Expiry">
                <select className={inputCls} value={filters.expiry} onChange={(e) => setFilter('expiry', e.target.value)}>
                  <option value="ALL">All expiries</option>
                  {expiryOptions.map((e) => (
                    <option key={e} value={e}>{e}</option>
                  ))}
                </select>
              </Field>
              <Field label="Option type">
                <Segmented
                  value={filters.type}
                  onChange={(v) => setFilter('type', v)}
                  options={[
                    { value: 'ALL', label: 'All' },
                    { value: 'C', label: 'Calls' },
                    { value: 'P', label: 'Puts' },
                  ]}
                />
              </Field>
              <Field label="Buy leg on">
                <Segmented
                  value={filters.buyOn}
                  onChange={(v) => setFilter('buyOn', v)}
                  options={[
                    { value: 'ALL', label: 'Both' },
                    { value: 'Delta', label: 'Delta' },
                    { value: 'Bybit', label: 'Bybit' },
                  ]}
                />
              </Field>
            </Rail>

            <Rail title="Spread filter">
              <div className="grid grid-cols-2 gap-2.5">
                <Field label="Min diff $">
                  <input type="number" step="0.1" className={inputCls} value={filters.minDiff} onChange={(e) => setFilter('minDiff', parseFloat(e.target.value) || 0)} />
                </Field>
                <Field label="Min price $">
                  <input type="number" step="0.1" className={inputCls} value={filters.minPrice} onChange={(e) => setFilter('minPrice', parseFloat(e.target.value) || 0)} />
                </Field>
                <Field label="Min diff %">
                  <input type="number" step="1" className={inputCls} value={filters.minPct} onChange={(e) => setFilter('minPct', parseFloat(e.target.value) || 0)} />
                </Field>
                <Field label="Max diff %">
                  <input type="number" step="1" className={inputCls} value={filters.maxPct} onChange={(e) => setFilter('maxPct', parseFloat(e.target.value) || 0)} />
                </Field>
              </div>
            </Rail>

            <Rail title="Position">
              <div className="grid grid-cols-2 gap-2.5">
                <Field label="Quantity" hint="coins">
                  <input type="number" min="0" step="0.01" className={inputCls} value={filters.qty} onChange={(e) => setFilter('qty', Math.max(0, parseFloat(e.target.value) || 0))} />
                </Field>
                <Field label="Refresh" hint="sec">
                  <input type="number" min="2" step="1" className={inputCls} value={intervalSec} onChange={(e) => setIntervalSec(Math.max(2, parseInt(e.target.value, 10) || DEFAULT_INTERVAL))} />
                </Field>
              </div>
              <button
                type="button"
                onClick={resetFilters}
                className="h-8 w-full rounded-md border border-line bg-black/40 text-[13px] font-medium text-neutral-400 transition hover:border-white/15 hover:text-white"
              >
                Reset all filters
              </button>
            </Rail>

            {/* fee settings — collapsible, default collapsed */}
            <div className="border-t border-line/70">
              <div className="flex items-center gap-1 px-3.5 py-3">
                <button
                  type="button"
                  onClick={() => setFeeOpen((o) => !o)}
                  aria-expanded={feeOpen}
                  className="flex flex-1 items-center gap-2.5 rounded text-left transition hover:opacity-90"
                >
                  <svg
                    viewBox="0 0 24 24"
                    className={`h-3.5 w-3.5 text-signal transition-transform duration-300 ${feeOpen ? 'rotate-90' : ''}`}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M9 6l6 6-6 6" />
                  </svg>
                  <span className="text-[11px] font-semibold uppercase tracking-[0.2em] text-signal">
                    Fee settings
                  </span>
                  <span className="ml-auto rounded bg-signal/10 px-1.5 py-0.5 font-mono text-[10px] text-signal/90">
                    {feeOpen ? 'hide' : 'show'}
                  </span>
                </button>

                <InfoTip label="Fee model info">
                  <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-signal">
                    Fee model
                  </div>
                  <p className="font-mono text-[11px] leading-relaxed text-neutral-200">
                    per leg: fee = min( taker% × spot , cap% × premium )
                  </p>
                  <div className="mt-2 border-t border-line/70 pt-2 font-mono text-[11px] leading-relaxed text-neutral-300">
                    Delta {filters.delta.taker}% · cap {filters.delta.cap}%
                    <span className="mx-1.5 text-neutral-500">|</span>
                    Bybit {filters.bybit.taker}% · cap {filters.bybit.cap}%
                  </div>
                </InfoTip>
              </div>

              {feeOpen && (
                <div className="anim-up border-t border-line/70 px-3.5 pb-4 pt-3.5">
                  <div className="grid grid-cols-2 gap-2.5">
                    <Field label="Δ taker %">
                      <input type="number" step="0.01" className={inputCls} value={filters.delta.taker} onChange={(e) => setFee('delta', 'taker', parseFloat(e.target.value) || 0)} />
                    </Field>
                    <Field label="Δ cap %">
                      <input type="number" step="0.5" className={inputCls} value={filters.delta.cap} onChange={(e) => setFee('delta', 'cap', parseFloat(e.target.value) || 0)} />
                    </Field>
                    <Field label="B taker %">
                      <input type="number" step="0.01" className={inputCls} value={filters.bybit.taker} onChange={(e) => setFee('bybit', 'taker', parseFloat(e.target.value) || 0)} />
                    </Field>
                    <Field label="B cap %">
                      <input type="number" step="0.5" className={inputCls} value={filters.bybit.cap} onChange={(e) => setFee('bybit', 'cap', parseFloat(e.target.value) || 0)} />
                    </Field>
                  </div>
                </div>
              )}
            </div>
          </aside>

          {/* ---------------------------- main ---------------------------- */}
          <main className="min-w-0 flex-1 space-y-4 p-4">
            {/* KPI row */}
            <section className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
              <KPI label="Matched" value={stats.matched} sub="contracts on both venues" />
              <KPI
                label="Opportunities"
                value={stats.opportunities}
                sub={filters.onlyProfitable ? 'all opportunities · filters bypassed' : 'click to show all opportunities'}
                tone={stats.opportunities ? 'up' : 'flat'}
                accent="bg-signal"
                onClick={() => setFilter('onlyProfitable', !filters.onlyProfitable)}
                active={filters.onlyProfitable}
              />
              <KPI label="Rows shown" value={stats.shown} sub="after filters" />
              <KPI
                label="Best net edge"
                value={`$${fmt(stats.bestNet)}`}
                sub="per coin, fees applied"
                tone={stats.bestNet > 0 ? 'up' : 'flat'}
              />
              <KPI
                label="Best PnL"
                value={`$${fmt(stats.bestPnl)}`}
                sub={`@ ${filters.qty} coin`}
                tone={stats.bestPnl > 0 ? 'up' : 'flat'}
              />
              <KPI
                label="Total PnL"
                value={`$${fmt(stats.totalPnl)}`}
                sub="rows shown"
                tone={stats.totalPnl > 0 ? 'up' : stats.totalPnl < 0 ? 'down' : 'flat'}
              />
            </section>

            {/* sources health */}
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 rounded-lg border border-line bg-panel/60 px-3.5 py-2 font-mono text-[12px] text-neutral-400">
              <span className="text-[11px] font-semibold uppercase tracking-[0.18em] text-neutral-400">
                Feeds
              </span>
              {statusEntries.length === 0 && <span>connecting to exchanges…</span>}
              {statusEntries.map(([name, val]) => (
                <span key={name} className="inline-flex items-center gap-1.5">
                  <span className={`h-1.5 w-1.5 rounded-full ${val === 'error' ? 'bg-loss' : 'bg-signal'}`} />
                  {name}
                  <span className="text-neutral-400">
                    {val === 'error' ? 'fetch failed' : `${val} contracts`}
                  </span>
                </span>
              ))}
              {error && <span className="text-loss">· {error}</span>}
            </div>

            {/* data grid */}
            <section className="overflow-hidden rounded-lg border border-line bg-panel">
              <div className="max-h-[calc(100vh-15rem)] overflow-auto">
                <table className="w-full min-w-310 border-collapse text-[13px]">
                  <thead className="sticky top-0 z-10 bg-panel2 shadow-[0_1px_0_0_rgba(255,255,255,0.07)]">
                    <tr>
                      {COLUMNS.map((c) => {
                        const active = c.sort && sort.key === c.sort
                        return (
                          <th
                            key={c.key}
                            onClick={c.sort ? () => toggleSort(c.sort) : undefined}
                            className={`whitespace-nowrap border-b border-line px-3 py-2.5 text-[11px] font-semibold uppercase tracking-[0.12em] ${
                              c.align === 'right' ? 'text-right' : 'text-left'
                            } ${c.sort ? 'cursor-pointer select-none hover:text-white' : ''} ${
                              active ? 'text-signal' : 'text-neutral-300'
                            }`}
                          >
                            {c.label}
                            {c.sort && (
                              <span className="ml-1 text-[10px] opacity-80">
                                {active ? (sort.dir === 'desc' ? '▼' : '▲') : '↕'}
                              </span>
                            )}
                          </th>
                        )
                      })}
                    </tr>
                  </thead>
                  <tbody className="font-mono tabular-nums">
                    {loading && !hasData && (
                      <tr>
                        <td colSpan={COLUMNS.length} className="px-3 py-20 text-center text-neutral-400">
                          Fetching both exchanges…
                        </td>
                      </tr>
                    )}
                    {!loading && rows.length === 0 && (
                      <tr>
                        <td colSpan={COLUMNS.length} className="px-3 py-20 text-center text-neutral-400">
                          No contracts match these filters — lower “Min diff %” or widen “Max diff %”.
                        </td>
                      </tr>
                    )}
                    {rows.map((r, i) => (
                      <tr
                        key={`${r.asset}-${r.expiry}-${r.strike}-${r.cp}-${i}`}
                        onClick={() => go(rowKeyOf(r))}
                        title="Click to open detail view"
                        className={`cursor-pointer border-b border-line/50 transition hover:bg-white/[0.035] ${
                          r.diff > 0 ? 'bg-signal/2' : ''
                        }`}
                      >
                        {COLUMNS.map((c) => renderCell(r, c))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <footer className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[12px] text-neutral-400">
              <span>
                Cross-venue spreads are indicative · fees applied per leg as
                {' '}
                <span className="font-mono text-neutral-400">min(taker% × spot, cap% × premium)</span>
                {' '}
                · verify depth, settlement and contract size before trading.
              </span>
              <span className="font-mono">ScaleIn · Options Arb Terminal</span>
            </footer>
          </main>
        </div>
      </div>
    </div>
  )
}

/* ----------------------------- auth gate ----------------------------- */

function BootScreen() {
  return (
    <div className="grid min-h-screen place-items-center bg-[#06080a]">
      <div className="flex flex-col items-center gap-4">
        <span className="grid h-11 w-11 place-items-center rounded-xl bg-signal/10 ring-1 ring-signal/25 shadow-[0_0_40px_-10px_rgba(5,223,114,0.8)]">
          <svg
            viewBox="0 0 24 24"
            className="h-5 w-5"
            fill="none"
            stroke="#05df72"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M4 18l5-5 3.5 3.5L20 7" />
            <path d="M15 7h5v5" />
          </svg>
        </span>
        <span className="font-mono text-[11px] uppercase tracking-[0.28em] text-neutral-400">
          loading scalein
        </span>
      </div>
    </div>
  )
}

function App() {
  // undefined = session check chal raha hai, null = logged out, object = logged in.
  const [session, setSession] = useState(undefined)
  const [authOpen, setAuthOpen] = useState(false)
  const [authMode, setAuthMode] = useState('signup')

  useEffect(() => {
    let alive = true
    supabase.auth.getSession().then(({ data }) => {
      if (alive) setSession(data.session ?? null)
    })
    const { data: sub } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next ?? null)
    })
    return () => {
      alive = false
      sub.subscription.unsubscribe()
    }
  }, [])

  const openAuth = (mode) => {
    setAuthMode(mode)
    setAuthOpen(true)
  }

  if (session === undefined) return <BootScreen />

  // Login/signup ke baad hi terminal accessible hai.
  if (!session) {
    return (
      <>
        <Landing onSignIn={() => openAuth('signin')} onSignUp={() => openAuth('signup')} />
        <AuthModal open={authOpen} initialMode={authMode} onClose={() => setAuthOpen(false)} />
      </>
    )
  }

  return <ArbitrationTerminal user={session.user} onSignOut={() => supabase.auth.signOut()} />
}

export default App
