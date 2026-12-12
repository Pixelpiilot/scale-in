// Sirf wahi assets jo dono exchanges par identical hain — arbitrage sirf tab valid hai.
export const ASSETS = ['BTC', 'ETH']

const MONTHS = {
  JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06',
  JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12',
}

const num = (v) => {
  const n = parseFloat(v)
  return Number.isFinite(n) && n > 0 ? n : null
}

async function getJSON(url) {
  const res = await fetch(url, { headers: { Accept: 'application/json' } })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.json()
}

// Bybit option symbols look like: BTC-26FEB27-46000-C-USDT
async function fetchBybit() {
  const quotes = {}
  const status = {}

  await Promise.all(
    ASSETS.map(async (asset) => {
      try {
        const json = await getJSON(
          `/proxy/bybit/v5/market/tickers?category=option&baseCoin=${asset}`,
        )
        let count = 0
        for (const t of json.result?.list ?? []) {
          const parts = t.symbol.split('-')
          const m = /^(\d{1,2})([A-Z]{3})(\d{2})$/.exec(parts[1] ?? '')
          if (!m || !MONTHS[m[2]]) continue
          const expiry = `20${m[3]}-${MONTHS[m[2]]}-${m[1].padStart(2, '0')}`
          quotes[`${parts[0]}|${expiry}|${Number(parts[2])}|${parts[3]}`] = {
            bid: num(t.bid1Price),
            ask: num(t.ask1Price),
            iv: num(t.markIv),
            // Fee notional ke liye underlying price (Bybit options = 1 coin per contract).
            spot: num(t.underlyingPrice) ?? num(t.indexPrice),
          }
          count += 1
        }
        status[`Bybit ${asset}`] = count
      } catch {
        status[`Bybit ${asset}`] = 'error'
      }
    }),
  )

  return { quotes, status }
}

// Delta option symbols look like: C-BTC-32000-181226 (call) / P-BTC-32000-181226 (put)
async function fetchDelta() {
  const quotes = {}
  const status = {}

  try {
    const json = await getJSON(
      '/proxy/delta/v2/tickers?contract_types=call_options,put_options',
    )
    const counts = {}
    for (const t of json.result ?? []) {
      const parts = t.symbol.split('-')
      if (parts.length < 4 || !ASSETS.includes(parts[1])) continue
      const s = parts[3] // DDMMYY
      const expiry = `20${s.slice(4, 6)}-${s.slice(2, 4)}-${s.slice(0, 2)}`
      quotes[`${parts[1]}|${expiry}|${Number(parts[2])}|${parts[0]}`] = {
        bid: num(t.quotes?.best_bid),
        ask: num(t.quotes?.best_ask),
        iv: num(t.quotes?.mark_iv),
        // Fee notional ke liye underlying spot (Delta prices per 1 underlying quoted hain).
        spot: num(t.spot_price),
      }
      counts[parts[1]] = (counts[parts[1]] ?? 0) + 1
    }
    ASSETS.forEach((a) => {
      status[`Delta ${a}`] = counts[a] ?? 0
    })
  } catch {
    ASSETS.forEach((a) => {
      status[`Delta ${a}`] = 'error'
    })
  }

  return { quotes, status }
}

export async function fetchAll() {
  const [delta, bybit] = await Promise.all([fetchDelta(), fetchBybit()])
  return {
    delta: delta.quotes,
    bybit: bybit.quotes,
    status: { ...delta.status, ...bybit.status },
    updatedAt: new Date(),
  }
}

// Lightweight live price feed — sirf BTC/ETH ka index price, options chain (heavy) se alag.
// Header ticker isi ko fast interval par poll karta hai taaki price live lage.
// Bybit: spot ticker lastPrice. Delta India: index spot_price.
export async function fetchSpots() {
  const spots = {}
  await Promise.all(
    ASSETS.map(async (asset) => {
      const [bybit, delta] = await Promise.allSettled([
        getJSON(`/proxy/bybit/v5/market/tickers?category=spot&symbol=${asset}USDT`),
        getJSON(`/proxy/delta/v2/tickers/${asset}USD`),
      ])
      spots[asset] = {
        bybit: bybit.status === 'fulfilled' ? num(bybit.value.result?.list?.[0]?.lastPrice) : null,
        delta: delta.status === 'fulfilled' ? num(delta.value.result?.spot_price) : null,
      }
    }),
  )
  return spots
}
