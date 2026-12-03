import { useMemo, useRef, useState } from 'react'
import type { FundCapitalFlow, FundNavPoint } from '../api'

/** NAV history as one self-contained SVG graphic (headline, KPI tiles, NAV line
 * with monthly returns / peak / largest drawdown / deposit entry points, and an
 * AUM-after-flows strip), so the same picture shows on the dashboard and
 * downloads as a PNG for the portfolio-update emails. Everything is derived
 * from nav_history.csv + capital_events.csv; investor ids never appear. */

const W = 1200
const PAD = 48
const L = 96 // plot left (room for y labels)
const R = W - PAD - 100 // plot right (room for end-of-line labels)
const H = 914

const BLUE = '#1D4ED8'
const ORANGE = '#C2410C'
const INK = '#111827'
const MUTED = '#5B6474'
const GRID = '#E5E7EB'
const FONT = "Manrope, Inter, -apple-system, 'Segoe UI', Helvetica, Arial, sans-serif"

const DAY = 86400000
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

const toTime = (iso: string) => {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  return Date.UTC(y, m - 1, d)
}
const fmtDay = (t: number) => {
  const d = new Date(t)
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`
}
const fmtDayYear = (t: number) => `${fmtDay(t)} ${new Date(t).getUTCFullYear()}`
const pct = (r: number, digits = 2) => `${r >= 0 ? '+' : '−'}${Math.abs(r * 100).toFixed(digits)}%`
const lakh = (n: number) => {
  if (Math.abs(n) >= 1e7) return `₹${(n / 1e7).toFixed(2)} Cr`
  if (Math.abs(n) >= 1e5) return `₹${(n / 1e5).toFixed(2)} L`
  return `₹${Math.round(n / 1000)}k`
}
const plainMoney = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`

interface Pt {
  t: number
  nav: number
  aum: number // after that day's flows
  flows: FundCapitalFlow[]
}

function niceStep(range: number) {
  for (const s of [0.25, 0.5, 1, 2, 5, 10, 20, 50, 100]) if (range / s <= 6) return s
  return 200
}

function buildModel(history: FundNavPoint[], flows: FundCapitalFlow[]) {
  // Struck NAVs: nav_history plus the NAV each capital event transacted at
  // (covers launch day and any NAV struck only via a backdated event).
  const byDay = new Map<number, number>()
  for (const f of flows) byDay.set(toTime(f.date), f.nav)
  for (const h of history) byDay.set(toTime(h.date), h.nav)
  const days = [...byDay.keys()].sort((a, b) => a - b)

  const sortedFlows = [...flows].sort((a, b) => toTime(a.date) - toTime(b.date))
  let units = 0
  let fi = 0
  const pts: Pt[] = days.map((t) => {
    const today: FundCapitalFlow[] = []
    while (fi < sortedFlows.length && toTime(sortedFlows[fi].date) <= t) {
      const f = sortedFlows[fi++]
      units += f.type === 'WITHDRAWAL' ? -Math.abs(f.units) : f.units
      if (toTime(f.date) === t) today.push(f)
    }
    const nav = byDay.get(t)!
    const recorded = history.find((h) => toTime(h.date) === t)
    // No capital events at all (older data): fall back to the recorded AUM.
    const aum = units > 0 ? units * nav : (recorded?.aum ?? 0)
    return { t, nav, aum, flows: today }
  })

  const first = pts[0]
  const last = pts[pts.length - 1]
  const t0 = first.t
  const t1 = Math.max(last.t, t0 + DAY)
  const X = (t: number) => L + ((t - t0) / (t1 - t0)) * (R - L)

  // Peak and largest peak-to-trough drawdown.
  let peakI = 0
  let runPeakI = 0
  let dd = { r: 0, from: 0, to: 0 }
  pts.forEach((p, i) => {
    if (p.nav > pts[runPeakI].nav) runPeakI = i
    if (p.nav > pts[peakI].nav) peakI = i
    const r = p.nav / pts[runPeakI].nav - 1
    if (r < dd.r) dd = { r, from: runPeakI, to: i }
  })

  // Calendar-month returns: last NAV of the month vs last NAV of the month before.
  const months: { key: string; label: string; long: string; start: number; end: number; ret: number }[] = []
  let prevClose = first.nav
  const startD = new Date(t0)
  for (let y = startD.getUTCFullYear(), m = startD.getUTCMonth(); Date.UTC(y, m, 1) <= t1; m === 11 ? (y++, (m = 0)) : m++) {
    const ms = Date.UTC(y, m, 1)
    const me = Date.UTC(y, m + 1, 1)
    const inMonth = pts.filter((p) => p.t >= ms && p.t < me)
    const close = inMonth.length ? inMonth[inMonth.length - 1].nav : prevClose
    months.push({ key: `${y}-${m}`, label: MONTHS[m], long: MONTHS_LONG[m], start: Math.max(ms, t0), end: Math.min(me, t1), ret: close / prevClose - 1 })
    prevClose = close
  }

  const navs = pts.map((p) => p.nav).concat(first.nav)
  const lo0 = Math.min(...navs)
  const hi0 = Math.max(...navs)
  const step = niceStep(Math.max(hi0 - lo0, 0.5))
  // Extra room under the launch line when it sits at the bottom, for its label.
  const lo = Math.min(Math.floor(lo0 / step) * step - step * 0.15, first.nav - step * 0.6)
  const hi = Math.ceil(hi0 / step) * step + step * 0.15
  const ticks: number[] = []
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) ticks.push(+v.toFixed(4))

  const deposits = flows.filter((f) => f.type === 'DEPOSIT')
  const biggest = deposits.length > 1 ? deposits.reduce((a, b) => (b.amount > a.amount ? b : a)) : null

  return { pts, first, last, t0, t1, X, peakI, dd, months, lo, hi, ticks, step, biggest }
}

export default function NavHistoryChart({ history, flows }: { history: FundNavPoint[]; flows: FundCapitalFlow[] }) {
  const svgRef = useRef<SVGSVGElement>(null)
  const [hoverI, setHoverI] = useState<number | null>(null)
  const [exporting, setExporting] = useState(false)
  const m = useMemo(() => buildModel(history, flows), [history, flows])
  const { pts, first, last, X, dd, months } = m

  // NAV plot geometry
  const T = 384
  const B = 650
  const Y = (v: number) => T + ((m.hi - v) / (m.hi - m.lo)) * (B - T)
  // AUM strip geometry
  const AT = 776
  const AB = 852
  const aumMax = Math.max(...pts.map((p) => p.aum), 1) * 1.1
  const YA = (v: number) => AB - (v / aumMax) * (AB - AT)

  const peak = pts[m.peakI]
  const sinceLaunch = last.nav / first.nav - 1
  const offPeak = last.nav / peak.nav - 1
  const curMonth = months[months.length - 1]
  const prevMonth = months.length > 1 ? months[months.length - 2] : null
  const hasDD = dd.r < -0.005

  const takeaway1 = `${sinceLaunch >= 0 ? 'Up' : 'Down'} ${Math.abs(sinceLaunch * 100).toFixed(2)}% since launch on ${fmtDayYear(first.t)}; ${curMonth.long} so far ${pct(curMonth.ret)}.`
  const takeaway2 = hasDD
    ? `Largest drop: ${pct(dd.r, 1)} from ${fmtDay(pts[dd.from].t)} to ${fmtDay(pts[dd.to].t)}.${offPeak < -0.0005 ? ` NAV is ${Math.abs(offPeak * 100).toFixed(2)}% below its ${peak.nav.toFixed(2)} peak.` : ' NAV is at its peak.'}`
    : offPeak < -0.0005
      ? `NAV is ${Math.abs(offPeak * 100).toFixed(2)}% below its ${peak.nav.toFixed(2)} peak of ${fmtDay(peak.t)}.`
      : 'NAV is at its all-time high.'

  const kpis = [
    { label: 'NAV per unit', value: last.nav.toFixed(2), sub: fmtDayYear(last.t), color: INK },
    { label: 'Since launch', value: pct(sinceLaunch), sub: `from ${first.nav.toFixed(2)} on ${fmtDay(first.t)}`, color: sinceLaunch >= 0 ? BLUE : ORANGE },
    { label: curMonth.long, value: pct(curMonth.ret), sub: prevMonth ? `${prevMonth.long.slice(0, 3)}: ${pct(prevMonth.ret)}` : 'first month', color: curMonth.ret >= 0 ? BLUE : ORANGE },
    { label: 'Below peak', value: offPeak < -0.00005 ? pct(offPeak) : 'At peak', sub: `peak ${peak.nav.toFixed(2)} on ${fmtDay(peak.t)}`, color: offPeak < -0.00005 ? ORANGE : BLUE },
    { label: 'Fund size', value: lakh(last.aum), sub: last.flows.length ? `after ${lakh(last.flows.reduce((s, f) => s + (f.type === 'DEPOSIT' ? f.amount : -f.amount), 0))} on ${fmtDay(last.t)}` : `as of ${fmtDay(last.t)}`, color: INK },
  ]
  const tileW = (W - 2 * PAD - 4 * 14) / 5

  const seg = (a: Pt, b: Pt) => `M${X(a.t).toFixed(1)},${Y(a.nav).toFixed(1)} L${X(b.t).toFixed(1)},${Y(b.nav).toFixed(1)}`
  const GAP_DAYS = 21
  const solid: string[] = []
  const gaps: { d: string; mx: number; my: number; w: number }[] = []
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]
    const b = pts[i]
    if ((b.t - a.t) / DAY > GAP_DAYS) gaps.push({ d: seg(a, b), mx: (X(a.t) + X(b.t)) / 2, my: (Y(a.nav) + Y(b.nav)) / 2, w: X(b.t) - X(a.t) })
    else solid.push(seg(a, b))
  }
  const area =
    pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.t).toFixed(1)},${Y(p.nav).toFixed(1)}`).join(' ') +
    ` L${X(last.t).toFixed(1)},${Y(first.nav).toFixed(1)} L${X(first.t).toFixed(1)},${Y(first.nav).toFixed(1)} Z`

  // AUM step path
  let aumD = `M${X(pts[0].t).toFixed(1)},${YA(0).toFixed(1)} L${X(pts[0].t).toFixed(1)},${YA(pts[0].aum).toFixed(1)}`
  for (let i = 1; i < pts.length; i++) aumD += ` L${X(pts[i].t).toFixed(1)},${YA(pts[i - 1].aum).toFixed(1)} L${X(pts[i].t).toFixed(1)},${YA(pts[i].aum).toFixed(1)}`
  aumD += ` L${X(last.t).toFixed(1)},${YA(0).toFixed(1)} Z`

  // End-of-line labels: keep the entry-NAV label clear of the current-NAV label.
  const curY = Y(last.nav)
  const big = m.biggest
  const bigY = big ? Y(big.nav) : 0
  const bigLabelY = big ? (Math.abs(bigY - curY) < 34 ? (bigY < curY ? curY - 34 : curY + 40) : bigY) : 0
  const bigPt = big ? pts.find((p) => p.t === toTime(big.date)) : undefined

  const onMove = (e: React.PointerEvent<SVGRectElement>) => {
    const ctm = svgRef.current?.getScreenCTM()
    if (!ctm) return
    const vx = (e.clientX - ctm.e) / ctm.a
    let i = 0
    for (let k = 1; k < pts.length; k++) if (Math.abs(X(pts[k].t) - vx) < Math.abs(X(pts[i].t) - vx)) i = k
    setHoverI(i)
  }

  const download = () => {
    const svg = svgRef.current
    if (!svg) return
    setExporting(true)
    const clone = svg.cloneNode(true) as SVGSVGElement
    clone.querySelectorAll('[data-no-export]').forEach((n) => n.remove())
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
    clone.setAttribute('width', String(W))
    clone.setAttribute('height', String(H))
    const xml = new XMLSerializer().serializeToString(clone)
    const img = new Image()
    img.onload = () => {
      const scale = 2
      const canvas = document.createElement('canvas')
      canvas.width = W * scale
      canvas.height = H * scale
      const ctx = canvas.getContext('2d')!
      ctx.fillStyle = '#FFFFFF'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
      canvas.toBlob((blob) => {
        if (blob) {
          const a = document.createElement('a')
          a.href = URL.createObjectURL(blob)
          a.download = `ftl-nav-history-${new Date(last.t).toISOString().slice(0, 10)}.png`
          a.click()
          setTimeout(() => URL.revokeObjectURL(a.href), 1000)
        }
        setExporting(false)
      }, 'image/png')
    }
    img.onerror = () => setExporting(false)
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`
  }

  const hp = hoverI !== null ? pts[hoverI] : null
  const tipLines = hp
    ? [
        fmtDayYear(hp.t),
        `NAV ${hp.nav.toFixed(4)}`,
        `AUM ${plainMoney(hp.aum)}`,
        ...hp.flows.map((f) => `${f.type === 'DEPOSIT' ? 'Deposit' : 'Withdrawal'} ${plainMoney(f.amount)}`),
      ]
    : []
  const tipW = 230
  const tipH = 20 + tipLines.length * 22
  const tipX = hp ? Math.min(Math.max(X(hp.t) - tipW / 2, L), W - PAD - tipW) : 0
  const tipY = hp ? (Y(hp.nav) - tipH - 16 > T - 40 ? Y(hp.nav) - tipH - 16 : Y(hp.nav) + 16) : 0

  return (
    <div className="flex flex-col gap-2">
      <div className="flex justify-end">
        <button
          onClick={download}
          disabled={exporting}
          className="rounded-lg border border-gray-200 bg-white px-2.5 py-1 text-[11.5px] font-semibold text-gray-700 hover:bg-gray-50 disabled:text-gray-400"
        >
          {exporting ? 'Preparing…' : 'Download PNG for email'}
        </button>
      </div>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        width="100%"
        role="img"
        aria-label={`${takeaway1} ${takeaway2}`}
        style={{ display: 'block', fontFamily: FONT }}
        fontFamily={FONT}
      >
        <rect width={W} height={H} fill="#FFFFFF" />

        {/* Header */}
        <text x={PAD} y={58} fontSize="15" fontWeight="700" letterSpacing="1.8" fill={BLUE}>
          FRONTIER TRADELIGHT · PORTFOLIO UPDATE
        </text>
        <text x={PAD} y={100} fontSize="36" fontWeight="800" fill={INK}>
          NAV per unit since launch
        </text>
        <text x={W - PAD} y={100} fontSize="18" textAnchor="end" fill={MUTED}>
          {fmtDay(first.t)} – {fmtDayYear(last.t)}
        </text>
        <text x={PAD} y={144} fontSize="20" fill={INK}>
          {takeaway1}
        </text>
        <text x={PAD} y={172} fontSize="20" fill={hasDD ? ORANGE : INK}>
          {takeaway2}
        </text>

        {/* KPI tiles */}
        {kpis.map((k, i) => {
          const x = PAD + i * (tileW + 14)
          return (
            <g key={k.label}>
              <rect x={x} y={198} width={tileW} height={106} rx="12" fill="#fff" stroke={GRID} />
              <text x={x + 18} y={228} fontSize="13" fontWeight="700" letterSpacing="0.8" fill={MUTED}>
                {k.label.toUpperCase()}
              </text>
              <text x={x + 18} y={266} fontSize="31" fontWeight="800" fill={k.color}>
                {k.value}
              </text>
              <text x={x + 18} y={290} fontSize="13.5" fill={MUTED}>
                {k.sub}
              </text>
            </g>
          )
        })}

        {/* Month bands, labels and return chips */}
        {months.map((mo, i) => {
          const x1 = X(mo.start)
          const x2 = X(mo.end)
          const cx = (x1 + x2) / 2
          const label = pct(mo.ret)
          const chipW = label.length * 10 + 26
          return (
            <g key={mo.key}>
              {i % 2 === 1 && <rect x={x1} y={T - 8} width={x2 - x1} height={B - T + 8} fill="#F7F8FA" />}
              {x2 - x1 > 30 && (
                <text x={cx} y={B + 32} fontSize="17" textAnchor="middle" fill={MUTED}>
                  {mo.label}
                </text>
              )}
              {x2 - x1 >= chipW + 6 && (
                <g>
                  <rect x={cx - chipW / 2} y={T - 50} width={chipW} height={32} rx="16" fill={mo.ret >= 0 ? '#EFF4FF' : '#FFF4ED'} />
                  <text x={cx} y={T - 28} fontSize="17" fontWeight="700" textAnchor="middle" fill={mo.ret >= 0 ? BLUE : ORANGE}>
                    {label}
                  </text>
                </g>
              )}
            </g>
          )
        })}
        <text x={L - 12} y={T - 29} fontSize="13" textAnchor="end" fill={MUTED}>
          Month
        </text>

        {/* Largest drawdown band */}
        {hasDD && (
          <rect x={X(pts[dd.from].t)} y={T - 8} width={Math.max(X(pts[dd.to].t) - X(pts[dd.from].t), 3)} height={B - T + 8} fill="#FDE7DA" />
        )}

        {/* Grid */}
        {m.ticks.map((v) => (
          <g key={v}>
            <line x1={L} y1={Y(v)} x2={R} y2={Y(v)} stroke={GRID} />
            <text x={L - 12} y={Y(v) + 6} fontSize="16" textAnchor="end" fill={MUTED}>
              {m.step < 1 ? v.toFixed(2) : v.toFixed(0)}
            </text>
          </g>
        ))}
        <line x1={L} y1={Y(first.nav)} x2={R} y2={Y(first.nav)} stroke="#9CA3AF" strokeWidth="1.5" strokeDasharray="6 5" />
        <text x={L + 8} y={Y(first.nav) + 22} fontSize="15" fill={MUTED}>
          Launch NAV {first.nav.toFixed(2)}
        </text>

        {/* NAV line */}
        <path d={area} fill={BLUE} fillOpacity="0.07" />
        <path d={solid.join(' ')} fill="none" stroke={BLUE} strokeWidth="3.5" strokeLinejoin="round" strokeLinecap="round" />
        {gaps.map((g, i) => (
          <g key={i}>
            <path d={g.d} fill="none" stroke={BLUE} strokeWidth="2.5" strokeDasharray="3 7" strokeLinecap="round" />
            {g.w > 130 && (
              <text x={g.mx} y={g.my - 14} fontSize="14" textAnchor="middle" fill={MUTED}>
                no NAV struck
              </text>
            )}
          </g>
        ))}

        {/* Largest deposit's entry NAV, carried to today */}
        {big && bigPt && (
          <g>
            <line x1={X(bigPt.t)} y1={bigY} x2={X(last.t) + 6} y2={bigY} stroke={INK} strokeWidth="1.5" strokeDasharray="2 4" />
            <text x={X(last.t) + 14} y={bigLabelY - 4} fontSize="15" fontWeight="700" fill={INK}>
              {big.nav.toFixed(2)}
            </text>
            <text x={X(last.t) + 14} y={bigLabelY + 14} fontSize="13" fill={MUTED}>
              {fmtDay(bigPt.t)} entry
            </text>
          </g>
        )}

        {/* Capital flows on the line */}
        {pts
          .filter((p) => p.flows.length)
          .map((p) => {
            const x = X(p.t)
            const y = Y(p.nav)
            const out = p.flows.every((f) => f.type === 'WITHDRAWAL')
            return out ? (
              <path key={p.t} d={`M${x - 8},${y - 6} L${x + 8},${y - 6} L${x},${y + 8} Z`} fill="#fff" stroke={ORANGE} strokeWidth="2" />
            ) : (
              <path key={p.t} d={`M${x},${y - 8} L${x + 8},${y} L${x},${y + 8} L${x - 8},${y} Z`} fill="#fff" stroke={INK} strokeWidth="2" />
            )
          })}

        {/* Peak */}
        {m.peakI !== pts.length - 1 && (
          <g>
            <circle cx={X(peak.t)} cy={Y(peak.nav)} r="6" fill={BLUE} stroke="#fff" strokeWidth="2" />
            <text x={X(peak.t) - 14} y={Y(peak.nav) - 6} fontSize="16" fontWeight="700" textAnchor="end" fill={INK}>
              Peak {peak.nav.toFixed(2)}
            </text>
            <text x={X(peak.t) - 14} y={Y(peak.nav) + 14} fontSize="14" textAnchor="end" fill={MUTED}>
              {fmtDay(peak.t)}
            </text>
          </g>
        )}

        {/* Drawdown label, beside the trough */}
        {hasDD && (
          <g>
            <text x={X(pts[dd.to].t) + 10} y={T + 14} fontSize="16" fontWeight="700" fill={ORANGE}>
              {pct(dd.r, 1)}
            </text>
            <text x={X(pts[dd.to].t) + 10} y={T + 32} fontSize="13" fill={ORANGE}>
              largest drop
            </text>
          </g>
        )}

        {/* Today */}
        <circle cx={X(last.t)} cy={curY} r="7" fill={BLUE} stroke="#fff" strokeWidth="2.5" />
        <text x={X(last.t) + 14} y={curY + 7} fontSize="20" fontWeight="800" fill={BLUE}>
          {last.nav.toFixed(2)}
        </text>

        {/* Legend */}
        <g fontSize="14" fill={MUTED}>
          <line x1={L} y1={711} x2={L + 28} y2={711} stroke={BLUE} strokeWidth="3.5" />
          <text x={L + 36} y={716}>NAV per unit</text>
          <path d={`M${L + 160},703 L${L + 168},711 L${L + 160},719 L${L + 152},711 Z`} fill="#fff" stroke={INK} strokeWidth="2" />
          <text x={L + 178} y={716}>Deposit (buys units at that day’s NAV)</text>
          {hasDD && (
            <>
              <rect x={L + 460} y={704} width="18" height="14" fill="#FDE7DA" />
              <text x={L + 486} y={716}>Largest drawdown</text>
            </>
          )}
          {big && (
            <>
              <line x1={L + 650} y1={711} x2={L + 678} y2={711} stroke={INK} strokeWidth="1.5" strokeDasharray="2 4" />
              <text x={L + 686} y={716}>Entry NAV of largest deposit</text>
            </>
          )}
        </g>

        {/* AUM strip */}
        <text x={PAD} y={760} fontSize="14" fontWeight="700" letterSpacing="1.2" fill={MUTED}>
          FUND SIZE (AUM, AFTER FLOWS)
        </text>
        <line x1={L} y1={AB} x2={R} y2={AB} stroke={GRID} />
        <path d={aumD} fill="#CBD5E1" />
        {months.map((mo) => (
          <line key={mo.key} x1={X(mo.start)} y1={AB} x2={X(mo.start)} y2={AB + 6} stroke="#9CA3AF" />
        ))}
        {big && bigPt && (
          <text x={X(bigPt.t) - 12} y={Math.max(YA(bigPt.aum) + 18, AT + 10)} fontSize="15" fontWeight="700" textAnchor="end" fill={INK}>
            +{lakh(big.amount)} deposit · {fmtDay(bigPt.t)}
          </text>
        )}
        <text x={X(last.t) + 14} y={YA(last.aum) + 8} fontSize="19" fontWeight="800" fill={INK}>
          {lakh(last.aum)}
        </text>

        {/* Footer */}
        <text x={PAD} y={892} fontSize="13.5" fill={MUTED}>
          Unitised fund: deposits buy units at the day’s NAV, so new money grows fund size without moving NAV. Monthly return = last NAV of
        </text>
        <text x={PAD} y={910} fontSize="13.5" fill={MUTED}>
          the month vs the month before. Past performance does not guarantee future results.
        </text>

        {/* Hover (dashboard only, stripped from the PNG) */}
        <g data-no-export="">
          <rect
            x={L}
            y={T - 8}
            width={R - L + 40}
            height={B - T + 8}
            fill="transparent"
            onPointerMove={onMove}
            onPointerDown={onMove}
            onPointerLeave={() => setHoverI(null)}
          />
          {hp && (
            <g pointerEvents="none">
              <line x1={X(hp.t)} y1={T - 8} x2={X(hp.t)} y2={B} stroke="#9CA3AF" strokeDasharray="3 3" />
              <circle cx={X(hp.t)} cy={Y(hp.nav)} r="6" fill={BLUE} stroke="#fff" strokeWidth="2" />
              <rect x={tipX} y={tipY} width={tipW} height={tipH} rx="10" fill="#fff" stroke={GRID} />
              {tipLines.map((line, i) => (
                <text
                  key={i}
                  x={tipX + 14}
                  y={tipY + 28 + i * 22}
                  fontSize={i === 1 ? 17 : 15}
                  fontWeight={i === 1 ? 800 : 400}
                  fill={i === 1 ? BLUE : i === 0 ? MUTED : INK}
                >
                  {line}
                </text>
              ))}
            </g>
          )}
        </g>
      </svg>
    </div>
  )
}
