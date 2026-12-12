import { useEffect, useRef, useState } from 'react'

/* ------------------------------------------------------------------ */
/* content                                                             */
/* ------------------------------------------------------------------ */

const STATS = [
  { value: '617+', label: 'matched contracts' },
  { value: '2', label: 'venues live' },
  { value: '5s', label: 'refresh cycle' },
  { value: '0.01%', label: 'taker per leg' },
]

const FEATURES = [
  {
    title: 'Two venues, one book',
    body: 'Bybit aur Delta ka live option chain normalise ho kar matched contracts par ek hi table me aata hai.',
    d: 'M4 7h16M4 12h16M4 17h16',
  },
  {
    title: 'Cross-venue matching',
    body: 'Sirf wahi contracts dikhte hain jo dono exchanges par bilkul identical hain — asset, expiry, strike aur type.',
    d: 'M9 3v6M15 3v6M6 9h12v3a6 6 0 0 1-12 0zM12 18v3',
  },
  {
    title: 'Fee-aware net edge',
    body: 'Har leg par fee = min( taker% × spot , cap% × premium ). Jo edge bachta hai wahi net ke roop me dikhta hai.',
    d: 'M12 3v18M17 7.5c0-1.9-2.2-3-5-3s-5 1.1-5 3 2.2 3 5 3 5 1.1 5 3-2.2 3-5 3-5-1.1-5-3',
  },
  {
    title: 'Sizing & PnL',
    body: 'Quantity set karo aur har opportunity ka capital, net edge aur total PnL turant table me dikh jata hai.',
    d: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  },
  {
    title: 'Feed health monitor',
    body: 'Dono exchanges ka connection status live rehta hai. Stream ko pause ya turant refresh kar sakte ho.',
    d: 'M3 12h4l3-7 4 14 3-7h4',
  },
  {
    title: 'Filter, sort, focus',
    body: 'Asset, expiry, strike aur spread filters se sirf wahi rows saamne aati hain jo aapko chahiye.',
    d: 'M4 6h16l-6 7v6l-4 2v-8z',
  },
]

const STEPS = [
  {
    n: '01',
    title: 'Create an account',
    body: 'Sign up with your email and password. Access unlocks after email confirmation.',
  },
  {
    n: '02',
    title: 'The terminal opens',
    body: 'As soon as you sign in, the live arbitrage terminal loads with both venue feeds.',
  },
  {
    n: '03',
    title: 'Scan and size',
    body: 'Check the spread, the net edge after fees, set your position size — then decide the trade.',
  },
]

const MOCK_ROWS = [
  { asset: 'BTC', strike: '100,000 C', buy: 'Delta', sell: 'Bybit', net: '+78.42', pct: '3.2%' },
  { asset: 'ETH', strike: '4,800 C', buy: 'Bybit', sell: 'Delta', net: '+41.07', pct: '2.6%' },
  { asset: 'BTC', strike: '96,000 P', buy: 'Delta', sell: 'Bybit', net: '+26.15', pct: '1.8%' },
  { asset: 'ETH', strike: '4,400 P', buy: 'Bybit', sell: 'Delta', net: '+12.90', pct: '1.1%' },
]

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */

function Reveal({ children, delay = 0, className = '' }) {
  const ref = useRef(null)
  const [shown, setShown] = useState(false)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setShown(true)
          io.disconnect()
        }
      },
      { threshold: 0.12, rootMargin: '0px 0px -40px 0px' },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [])

  return (
    <div ref={ref} style={{ animationDelay: `${delay}ms` }} className={shown ? `anim-up ${className}` : `opacity-0 ${className}`}>
      {children}
    </div>
  )
}

function Mark() {
  return (
    <span className="grid h-8 w-8 place-items-center rounded-md bg-signal/10 ring-1 ring-signal/30 shadow-[0_0_24px_-8px_rgba(5,223,114,0.7)]">
      <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="#05df72" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 18l5-5 3.5 3.5L20 7" />
        <path d="M15 7h5v5" />
      </svg>
    </span>
  )
}

function GhostBtn({ children, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-md border border-line px-3.5 py-2 text-[13px] font-medium text-neutral-300 transition hover:border-white/20 hover:text-white"
    >
      {children}
    </button>
  )
}

function PrimaryBtn({ children, onClick, size = 'md' }) {
  const pad = size === 'lg' ? 'px-5 py-3 text-[14px]' : 'px-4 py-2 text-[13px]'
  return (
    <button
      type="button"
      onClick={onClick}
      className={`group relative overflow-hidden rounded-md bg-signal ${pad} font-semibold text-[#04120b] transition hover:brightness-110 active:scale-[0.99]`}
    >
      <span className="relative z-10 inline-flex items-center gap-2">
        {children}
        <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
          <path d="M5 12h14M13 6l6 6-6 6" />
        </svg>
      </span>
    </button>
  )
}

/* ------------------------------------------------------------------ */
/* page                                                                */
/* ------------------------------------------------------------------ */

export default function Landing({ onSignIn, onSignUp }) {
  const [scrolled, setScrolled] = useState(false)

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  return (
    <div className="relative min-h-screen overflow-x-hidden bg-[#06080a] text-neutral-300">
      {/* ambient background */}
      <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(70%_55%_at_80%_-10%,rgba(5,223,114,0.10),transparent_60%)]" />
      <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(50%_40%_at_5%_15%,rgba(59,91,255,0.06),transparent_65%)]" />

      <div className="relative">
        {/* ------------------------------- nav ------------------------------- */}
        <header
          className={`sticky top-0 z-40 border-b transition-colors duration-300 ${
            scrolled ? 'border-line bg-[#080a0d]/85 backdrop-blur-xl' : 'border-transparent bg-transparent'
          }`}
        >
          <div className="mx-auto flex h-16 max-w-6xl items-center gap-4 px-5">
            <div className="flex items-center gap-2.5">
              <Mark />
              <div className="flex items-baseline gap-1.5">
                <span className="text-[14px] font-semibold tracking-tight text-white">ScaleIn</span>
                <span className="text-[10px] font-semibold uppercase tracking-[0.24em] text-signal/70">
                  Terminal
                </span>
              </div>
            </div>

            <nav className="ml-6 hidden items-center gap-6 md:flex">
              {[
                ['Features', '#features'],
                ['How it works', '#how'],
                ['Venues', '#venues'],
              ].map(([label, href]) => (
                <a
                  key={href}
                  href={href}
                  className="text-[13px] text-neutral-400 transition hover:text-white"
                >
                  {label}
                </a>
              ))}
            </nav>

            <div className="ml-auto flex items-center gap-2.5">
              <GhostBtn onClick={onSignIn}>Sign in</GhostBtn>
              <PrimaryBtn onClick={onSignUp}>Get started</PrimaryBtn>
            </div>
          </div>
        </header>

        {/* ------------------------------- hero ------------------------------ */}
        <section className="mx-auto max-w-6xl px-5 pb-20 pt-14 lg:pt-20">
          <div className="grid items-center gap-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
            <div>
              <Reveal>
                <span className="inline-flex items-center gap-2 rounded-full border border-signal/25 bg-signal/[0.07] px-3 py-1.5">
                  <span className="relative flex h-1.5 w-1.5">
                    <span className="absolute inset-0 rounded-full bg-signal anim-ring" />
                    <span className="relative h-1.5 w-1.5 rounded-full bg-signal" />
                  </span>
                  <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-signal">
                    Bybit × Delta · live option feeds
                  </span>
                </span>
              </Reveal>

              <Reveal delay={90}>
                <h1 className="mt-6 text-[40px] font-semibold leading-[1.05] tracking-tight text-white sm:text-[52px]">
                  Options arbitrage,
                  <br />
                  <span className="shimmer">priced to the last cent.</span>
                </h1>
              </Reveal>

              <Reveal delay={180}>
                <p className="mt-5 max-w-[46ch] text-[15px] leading-relaxed text-neutral-400">
                  Do exchanges ke option quotes ek jagah. Identical contracts match hote hain, spread nikalti
                  hai, aur fees kaat ke asli net edge dikhti hai — bina spreadsheet ke.
                </p>
              </Reveal>

              <Reveal delay={260}>
                <div className="mt-8 flex flex-wrap items-center gap-3">
                  <PrimaryBtn size="lg" onClick={onSignUp}>
                    Create free account
                  </PrimaryBtn>
                  <GhostBtn onClick={onSignIn}>I already have one</GhostBtn>
                </div>
              </Reveal>

              <Reveal delay={340}>
                <dl className="mt-11 grid max-w-lg grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-4">
                  {STATS.map((s) => (
                    <div key={s.label}>
                      <dt className="font-mono text-[20px] font-semibold tabular-nums text-white">{s.value}</dt>
                      <dd className="mt-0.5 text-[11px] uppercase tracking-[0.12em] text-neutral-400">
                        {s.label}
                      </dd>
                    </div>
                  ))}
                </dl>
              </Reveal>
            </div>

            {/* terminal preview — pure markup, koi image nahi */}
            <Reveal delay={200}>
              <div className="relative">
                <div className="pointer-events-none absolute -inset-6 rounded-3xl bg-[radial-gradient(60%_60%_at_70%_10%,rgba(5,223,114,0.13),transparent_65%)]" />
                <div className="relative overflow-hidden rounded-xl border border-line bg-panel/90 shadow-2xl shadow-black/60 backdrop-blur">
                  <div className="flex items-center gap-2.5 border-b border-line px-3.5 py-3">
                    <span className="h-2.5 w-2.5 rounded-full bg-[#ff5f57]" />
                    <span className="h-2.5 w-2.5 rounded-full bg-[#febc2e]" />
                    <span className="h-2.5 w-2.5 rounded-full bg-[#28c840]" />
                    <span className="ml-2 font-mono text-[11px] uppercase tracking-[0.18em] text-neutral-400">
                      scalein · arb terminal
                    </span>
                    <span className="ml-auto inline-flex items-center gap-1.5 rounded-full border border-signal/25 bg-signal/8 px-2 py-0.5">
                      <span className="h-1.5 w-1.5 rounded-full bg-signal anim-blink" />
                      <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-signal">
                        live
                      </span>
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-3 border-b border-line/70 px-3.5 py-3">
                    {[
                      ['matched', '617'],
                      ['opportunities', '48'],
                      ['best net', '$78.42'],
                    ].map(([label, value], i) => (
                      <div key={label} className="rounded-lg border border-line bg-black/30 px-2.5 py-2">
                        <div className="text-[10px] uppercase tracking-[0.14em] text-neutral-400">{label}</div>
                        <div className={`mt-1 font-mono text-[15px] font-semibold tabular-nums ${i === 2 ? 'text-signal' : 'text-white'}`}>
                          {value}
                        </div>
                      </div>
                    ))}
                  </div>

                  <table className="w-full text-left font-mono text-[11.5px]">
                    <thead>
                      <tr className="text-[10px] uppercase tracking-[0.14em] text-neutral-400">
                        <th className="px-3.5 py-2 font-medium">Contract</th>
                        <th className="px-2 py-2 font-medium">Buy</th>
                        <th className="px-2 py-2 font-medium">Sell</th>
                        <th className="px-3.5 py-2 text-right font-medium">Net</th>
                      </tr>
                    </thead>
                    <tbody className="tabular-nums">
                      {MOCK_ROWS.map((r) => (
                        <tr key={`${r.asset}-${r.strike}`} className="border-t border-line/60">
                          <td className="px-3.5 py-2.5">
                            <span className="rounded bg-white/6 px-1.5 py-0.5 text-[11px] font-semibold text-neutral-100">
                              {r.asset}
                            </span>
                            <span className="ml-2 text-neutral-400">{r.strike}</span>
                          </td>
                          <td className="px-2 py-2.5 text-neutral-300">{r.buy}</td>
                          <td className="px-2 py-2.5 text-neutral-300">{r.sell}</td>
                          <td className="px-3.5 py-2.5 text-right font-semibold text-signal">
                            {r.net}
                            <span className="ml-2 text-[10px] font-medium text-neutral-400">{r.pct}</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>

                  <div className="flex items-center gap-2 border-t border-line px-3.5 py-2.5 font-mono text-[10.5px] text-neutral-400">
                    <span className="h-1.5 w-1.5 rounded-full bg-signal" />
                    bybit connected
                    <span className="mx-1 text-neutral-600">·</span>
                    <span className="h-1.5 w-1.5 rounded-full bg-signal" />
                    delta connected
                    <span className="ml-auto">fee-aware · per-leg capped</span>
                  </div>
                </div>
              </div>
            </Reveal>
          </div>
        </section>

        {/* ----------------------------- venues ----------------------------- */}
        <section id="venues" className="border-y border-line bg-panel/40">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-center gap-x-10 gap-y-4 px-5 py-7">
            <span className="text-[11px] font-semibold uppercase tracking-[0.2em] text-neutral-400">
              data from
            </span>
            {['Bybit Options', 'Delta Exchange', 'USDT-margined', 'BTC · ETH'].map((v) => (
              <span key={v} className="font-mono text-[13px] text-neutral-300">
                {v}
              </span>
            ))}
          </div>
        </section>

        {/* ---------------------------- features ---------------------------- */}
        <section id="features" className="mx-auto max-w-6xl px-5 py-20">
          <Reveal>
            <div className="max-w-2xl">
              <span className="text-[11px] font-semibold uppercase tracking-[0.22em] text-signal">
                terminal
              </span>
              <h2 className="mt-3 text-[30px] font-semibold leading-tight tracking-tight text-white sm:text-[36px]">
                Sab kuch jo ek spread trade lene se pehle chahiye
              </h2>
              <p className="mt-4 text-[15px] leading-relaxed text-neutral-400">
                Matching, pricing, fees aur sizing — sab ek hi dense screen par, live.
              </p>
            </div>
          </Reveal>

          <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((f, i) => (
              <Reveal key={f.title} delay={i * 70}>
                <div className="group h-full rounded-xl border border-line bg-panel p-5 transition hover:border-signal/25 hover:bg-panel2">
                  <span className="grid h-9 w-9 place-items-center rounded-lg bg-signal/10 ring-1 ring-signal/20">
                    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="#05df72" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                      <path d={f.d} />
                    </svg>
                  </span>
                  <h3 className="mt-4 text-[15px] font-semibold text-white">{f.title}</h3>
                  <p className="mt-2 text-[13px] leading-relaxed text-neutral-400">{f.body}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </section>

        {/* --------------------------- how it works -------------------------- */}
        <section id="how" className="border-t border-line bg-panel/30">
          <div className="mx-auto max-w-6xl px-5 py-20">
            <Reveal>
              <div className="max-w-2xl">
                <span className="text-[11px] font-semibold uppercase tracking-[0.22em] text-signal">
                  access
                </span>
                <h2 className="mt-3 text-[30px] font-semibold leading-tight tracking-tight text-white sm:text-[36px]">
                  Sign up, then the terminal opens
                </h2>
                <p className="mt-4 text-[15px] leading-relaxed text-neutral-400">
                  The terminal is private — no data is visible without an account.
                </p>
              </div>
            </Reveal>

            <div className="mt-12 grid gap-4 md:grid-cols-3">
              {STEPS.map((s, i) => (
                <Reveal key={s.n} delay={i * 90}>
                  <div className="relative h-full rounded-xl border border-line bg-panel p-5">
                    <span className="font-mono text-[28px] font-semibold leading-none text-signal/25">
                      {s.n}
                    </span>
                    <h3 className="mt-3 text-[15px] font-semibold text-white">{s.title}</h3>
                    <p className="mt-2 text-[13px] leading-relaxed text-neutral-400">{s.body}</p>
                  </div>
                </Reveal>
              ))}
            </div>

            <Reveal delay={280}>
              <div className="mt-12 flex flex-col items-start gap-4 rounded-xl border border-signal/20 bg-[linear-gradient(120deg,rgba(5,223,114,0.08),rgba(5,223,114,0.01))] p-6 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h3 className="text-[17px] font-semibold text-white">
                    Open the terminal — free account
                  </h3>
                  <p className="mt-1.5 text-[13px] text-neutral-400">
                    Sign up with email and password, confirm your email, and the live arb screen is ready.
                  </p>
                </div>
                <PrimaryBtn size="lg" onClick={onSignUp}>
                  Get started
                </PrimaryBtn>
              </div>
            </Reveal>
          </div>
        </section>

        {/* ----------------------------- footer ------------------------------ */}
        <footer className="border-t border-line">
          <div className="mx-auto flex max-w-6xl flex-col gap-4 px-5 py-8 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2.5">
              <Mark />
              <span className="text-[13px] font-semibold text-white">ScaleIn</span>
              <span className="font-mono text-[11px] text-neutral-400">Options Arb Terminal</span>
            </div>
            <p className="max-w-[52ch] text-[11.5px] leading-relaxed text-neutral-400">
              Quotes are indicative only. Yeh ek analysis tool hai, exchange ya broker nahi. Live depth,
              settlement aur contract size verify karne ke baad hi trade karein.
            </p>
          </div>
        </footer>
      </div>
    </div>
  )
}
