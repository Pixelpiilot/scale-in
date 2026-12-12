// Match contracts across venues and pick the best cross-exchange spread.
export function buildRows(deltaQuotes, bybitQuotes) {
  const rows = []

  for (const key of Object.keys(deltaQuotes)) {
    const b = bybitQuotes[key]
    if (!b) continue
    const d = deltaQuotes[key]
    const [asset, expiry, strike, cp] = key.split('|')

    const legs = []
    if (d.ask && b.bid) {
      legs.push({ buyOn: 'Delta', sellOn: 'Bybit', buyAt: d.ask, sellAt: b.bid, buySpot: d.spot, sellSpot: b.spot })
    }
    if (b.ask && d.bid) {
      legs.push({ buyOn: 'Bybit', sellOn: 'Delta', buyAt: b.ask, sellAt: d.bid, buySpot: b.spot, sellSpot: d.spot })
    }
    if (!legs.length) continue

    const best = legs.reduce((x, y) => (y.sellAt - y.buyAt > x.sellAt - x.buyAt ? y : x))
    const diff = best.sellAt - best.buyAt

    rows.push({
      asset,
      expiry,
      strike: Number(strike),
      cp,
      delta: d,
      bybit: b,
      ...best,
      diff,
      pct: (diff / best.buyAt) * 100,
    })
  }

  return rows
}

function comparator(key) {
  switch (key) {
    case 'pct':
      return (a, b) => b.pct - a.pct
    case 'net':
      return (a, b) => b.net - a.net
    case 'pnl':
      return (a, b) => b.pnl - a.pnl
    case 'capital':
      return (a, b) => b.capital - a.capital
    case 'strike':
    case 'exp':
      return (a, b) => a.expiry.localeCompare(b.expiry) || a.strike - b.strike
    case 'diff':
    default:
      return (a, b) => b.diff - a.diff
  }
}

// Har leg ka fee = min( taker% × notional , cap% × premium ).
// Delta: maker/taker 0.01%, cap 3.5% of premium. Bybit: maker/taker 0.01%, cap 5% of premium.
// notional = underlying spot × 1 coin (public quotes 1 coin ke basis par hain).
export function legFee(venue, spot, premium, fees) {
  if (!spot || !premium) return 0
  const cfg = venue === 'Delta' ? fees.delta : fees.bybit
  return Math.min((cfg.taker / 100) * spot, (cfg.cap / 100) * premium)
}

export function evaluate(rows, filters, sort) {
  const f = filters
  // Max diff % = 0 ka matlab: koi upper cap nahi.
  const maxPct = f.maxPct > 0 ? f.maxPct : Infinity
  // Opportunities mode: spread filters (min/max diff, min price) bypass ho jate hain
  // taaki saare available opportunities (diff > 0) table me dikhein.
  const opp = f.onlyProfitable
  const filtered = rows.filter(
    (r) =>
      (f.asset === 'ALL' || r.asset === f.asset) &&
      (f.expiry === 'ALL' || r.expiry === f.expiry) &&
      (f.type === 'ALL' || r.cp === f.type) &&
      (f.buyOn === 'ALL' || r.buyOn === f.buyOn) &&
      (opp ||
        (r.buyAt >= f.minPrice &&
          r.diff >= f.minDiff &&
          r.pct >= f.minPct &&
          r.pct <= maxPct)) &&
      (!opp || r.diff > 0),
  )

  const derived = filtered.map((r) => {
    const buyFee = legFee(r.buyOn, r.buySpot, r.buyAt, f)
    const sellFee = legFee(r.sellOn, r.sellSpot, r.sellAt, f)
    const fees = buyFee + sellFee
    const net = r.diff - fees
    const capital = r.buyAt * f.qty
    return { ...r, buyFee, sellFee, fees, net, capital, pnl: net * f.qty }
  })

  const cmp = comparator(sort.key)
  derived.sort((a, b) => (sort.dir === 'asc' ? -cmp(a, b) : cmp(a, b)))
  return derived
}

export function computeStats(allRows, shownRows) {
  const totalPnl = shownRows.reduce((t, r) => t + r.pnl, 0)
  return {
    matched: allRows.length,
    opportunities: allRows.filter((r) => r.diff > 0).length,
    shown: shownRows.length,
    bestNet: shownRows.length ? Math.max(...shownRows.map((r) => r.net)) : null,
    bestPnl: shownRows.length ? Math.max(...shownRows.map((r) => r.pnl)) : null,
    totalPnl: shownRows.length ? totalPnl : null,
  }
}
