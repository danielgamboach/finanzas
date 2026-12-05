import { useMemo, useRef, useState } from 'react';
import { HomeSkeleton } from '../ui/Skeletons';
import { inRange, monthBudget, monthRange, spend, sumSpend, weekRange } from '../lib/calc';
import { buildBudget, useBudgetData, weekAllowance } from '../lib/budget';
import { cycleLength, cycleRange } from '../lib/cycle';
import { amount, cap, crIso, crLocal, dayLabel, money, monthName, monthShort, shortK, todayCR, unitOf } from '../lib/format';
import { SPANS, useSpendSeries, type Span } from '../lib/spendSeries';
import { byKind } from '../lib/accounts';
import { normWords, txMerchant, txPhoto } from '../lib/merchants';
import type { Tx } from '../lib/types';
import { go, useApp, useTxs } from '../store';
import { Emo, Icon, Loading } from '../ui';
import { BalanceSummary, Button, Delta, HomeHeader, ListGroup, ListRow, MonthPulse, Progress, HomeHeaderButton, KaiButton, Loader, MenuButton, SpendChart, SummarySkeleton } from '../ds';
import { TxSheet } from '../ui/TxSheet';
import { usePendingCount } from '../ui/AppMenu';
import { openKai } from '../ui/Kai';
import { useMenu } from '../lib/menu';
import { primeKeyboard } from '../lib/keyboard';

export function MonthNav({ ym, setYm }: { ym: [number, number]; setYm: (v: [number, number]) => void }) {
  const t = todayCR();
  const isCurrent = ym[0] === t.y && ym[1] === t.m;
  const shift = (d: number) => {
    const dt = new Date(Date.UTC(ym[0], ym[1] + d, 1));
    setYm([dt.getUTCFullYear(), dt.getUTCMonth()]);
  };
  return (
    <div className="month-nav">
      <Button variant="secondary" size="xs" iconOnly onClick={() => shift(-1)} aria-label="Mes anterior"><Icon name="back" size={12} stroke={2.4} /></Button>
      <span className="month-nav-label">{cap(monthShort(ym[1]))} {ym[0]}</span>
      <Button variant="secondary" size="xs" iconOnly onClick={() => shift(1)} aria-label="Mes siguiente" disabled={isCurrent}><Icon name="angleRight" size={12} stroke={2.4} /></Button>
    </div>
  );
}

export function useMonth(): [[number, number], (v: [number, number]) => void] {
  const t = todayCR();
  const [ym, setYm] = useState<[number, number]>([t.y, t.m]);
  return [ym, setYm];
}

export function groupByDay(txs: Tx[]) {
  const out: { label: string; rows: Tx[]; total: number }[] = [];
  for (const t of txs) {
    const label = dayLabel(t.occurred_at);
    let g = out[out.length - 1];
    if (!g || g.label !== label) {
      g = { label, rows: [], total: 0 };
      out.push(g);
    }
    g.rows.push(t);
    g.total += spend(t);
  }
  return out;
}

export function goAdd(tipo: string) {
  primeKeyboard();
  go(`/agregar?tipo=${tipo}`);
}

/** Everything the home summary shows; shared by the phone and desktop homes. */
export function useHomeSummary() {
  const { space, categories, accounts, cur, fx, merchants: catalog } = useApp();
  const t = todayCR();
  const { cycles } = useApp();
  const cyc = cycleRange(0), prevCyc = cycleRange(-1); // PRM-12: the month starts on payday when set
  void cycles;
  const month = { from: cyc.from, to: cyc.to };
  const prevMonth = { from: prevCyc.from, to: prevCyc.to };
  const inName = cyc.custom ? 'este mes' : `en ${cyc.name}`;
  const week = weekRange(space?.week_start ?? 5);
  const range = useMemo(() => ({ from: [prevMonth.from, week.from].sort()[0], to: [month.to, week.to].sort()[1] }), [prevMonth.from, week.from, month.to, week.to]);
  const { txs, loading } = useTxs(range);
  const bd = useBudgetData(space?.id);
  if (!space) return null;
  // PRM-06: what's free this month (or what's left in the open plans while nothing comes in yet)
  const plan = bd ? buildBudget({ ...bd, categories, accounts, txs, spaceId: space.id, fx }) : null;
  const toSpendNow = plan ? (plan.hasIncome ? { left: plan.free, label: cap(`libre ${inName}`) } : plan.toSpend ? { left: plan.toSpend.left, label: 'Para gastar' } : null) : null;

  const inMonth = txs.filter((x) => inRange(x, month));
  const spent = sumSpend(inMonth);
  const budget = 0; // category limits moved to envelopes (SOB-09)

  // same day of last month; only when we really have last month's data
  const pl = crLocal(prevMonth.from);
  const py = pl.getUTCFullYear(), pm = pl.getUTCMonth();
  const prevDays = cycleLength(prevMonth);
  const pd = pl.getUTCDate();
  const prevTxs = txs.filter((x) => inRange(x, prevMonth));
  const hasPrev = prevTxs.some((x) => x.occurred_at < crIso(py, pm, pd + 3));
  const prevSoFar = sumSpend(prevTxs.filter((x) => x.occurred_at < crIso(py, pm, pd + Math.min(cyc.day, prevDays))));

  const shared = space.kind === 'shared';
  let label: string, value: number, negative = false;
  let delta: { text: string; good: boolean } | null = null;
  if (toSpendNow) {
    value = Math.abs(toSpendNow.left);
    negative = toSpendNow.left < 0;
    label = negative ? (shared ? 'Se pasaron del presupuesto' : 'Te pasaste del presupuesto') : toSpendNow.label;
  } else if (budget > 0) {
    const avail = budget - spent;
    value = Math.abs(avail);
    negative = avail < 0;
    label = negative ? (shared ? 'Se pasaron del presupuesto' : 'Te pasaste del presupuesto') : cap(`disponible ${inName}`);
    if (hasPrev) {
      const prevAvail = budget - prevSoFar;
      const good = avail >= prevAvail;
      if (prevAvail > 0) {
        const pct = Math.round(((avail - prevAvail) / prevAvail) * 100);
        delta = { text: `${pct > 0 ? '+' : pct < 0 ? '−' : ''}${Math.abs(pct)}%`, good };
      } else delta = { text: `${avail >= prevAvail ? '+' : '−'}${shortK(Math.abs(avail - prevAvail), cur, fx)}`, good };
    }
  } else {
    // no budget yet: what matters is how much has gone out
    value = spent;
    label = cap(`gastado ${inName}`);
    if (hasPrev && prevSoFar > 0) {
      const pct = Math.round(((spent - prevSoFar) / prevSoFar) * 100);
      delta = { text: `${pct > 0 ? '+' : pct < 0 ? '−' : ''}${Math.abs(pct)}%`, good: spent <= prevSoFar };
    }
  }
  const vsLabel = cyc.custom ? 'vs. mes anterior' : `vs. ${Math.min(t.d, prevDays)} ${monthShort(pm)}`;

  // the summary card: month spend (or this week's when the big number already is the month)
  const weekSpent = sumSpend(txs.filter((x) => inRange(x, week)));
  const cardLabel = budget > 0 ? cap(`gastado ${inName}`) : 'Esta semana';
  const cardValue = budget > 0 ? spent : weekSpent;
  const cardSub = budget > 0 ? `de ${money(budget, cur, fx)}` : null;

  // latest merchants as bubbles: photo when there is one, the category emoji otherwise
  const nowIso = new Date().toISOString();
  const seen = new Set<string>();
  const merchants: { key: string; tx: Tx }[] = [];
  for (const x of inMonth) {
    if (x.kind !== 'expense' || x.hold === 'void' || x.occurred_at > nowIso) continue;
    const mm = txMerchant(catalog, x);
    const key = mm ? `m:${mm.id}` : normWords(x.merchant || x.raw_merchant || x.id).trim();
    if (seen.has(key)) continue;
    seen.add(key);
    merchants.push({ key, tx: x });
  }

  const peek = accounts.filter((a) => !a.archived).sort(byKind).slice(0, 3);
  const recent = txs.filter((x) => x.occurred_at <= nowIso).slice(0, 14);
  // PRM-13: days left in the budget month (today counts) and the limits that need attention
  const daysLeft = Math.max(1, cycleLength(month) - Math.max(cyc.day, 1) + 1);
  const attention = (plan?.plans ?? []).filter((p) => p.cats[0] && p.amount > 0).map((p) => {
    const pct = p.spent / p.amount;
    const wk = p.line.weekly_alert ? weekAllowance(p.amount, space.week_start ?? 1) : null;
    const overWeek = !!wk && p.spent > wk.allowed;
    return { p, pct, overWeek };
  }).filter((x) => x.pct >= 0.8 || x.overWeek).sort((a, b) => b.pct - a.pct);
  // the pulse: share of the month gone and of its money used (what went out against what went out plus what's free)
  const len = cycleLength(month);
  const monthGone = Math.min(1, (Math.max(cyc.day, 1) - 0.5) / len);
  const moneyUsed = spent + Math.max(toSpendNow?.left ?? 0, 0) > 0 ? spent / (spent + Math.max(toSpendNow?.left ?? 0, 0)) : 0;
  const endDay = crLocal(new Date(new Date(month.to).getTime() - 86400000).toISOString());
  const ends = [`${crLocal(month.from).getUTCDate()} ${monthShort(crLocal(month.from).getUTCMonth())}`, `${endDay.getUTCDate()} ${monthShort(endDay.getUTCMonth())}`];
  const spentPct = hasPrev && prevSoFar > 0 ? Math.round(((spent - prevSoFar) / prevSoFar) * 100) : null;
  return { monthGone, moneyUsed, ends, spentPct, space, label, value, negative, delta, vsLabel, cardLabel, cardValue, cardSub, spent, budget, toSpend: toSpendNow, merchants, peek, recent, loading, txs, daysLeft, attention };
}

type HomeSummary = NonNullable<ReturnType<typeof useHomeSummary>>;

function readSpan(): Span {
  try {
    const v = localStorage.getItem('finanzas.home.span') as Span | null;
    return v && SPANS.some((s) => s.value === v) ? v : 'M';
  } catch {
    return 'M';
  }
}

/**
 * The top of Inicio (phone and desktop): what went out in the chosen range, the change against the
 * previous one, what's left of the month's budget, and the bars with the quick ranges (D S M 6M 1A YTD).
 */
export function SpendOverview({ h }: { h: HomeSummary }) {
  const { cur, fx, version } = useApp();
  const [span, setSpanState] = useState<Span>(readSpan);
  const setSpan = (v: Span) => {
    setSpanState(v);
    try {
      localStorage.setItem('finanzas.home.span', v);
    } catch {
      /* storage unavailable */
    }
  };
  const s = useSpendSeries(span, { spaceId: h.space.id, weekStart: h.space.week_start ?? 5, version, txs: h.txs });
  // keep the last numbers on screen while a new range loads
  const last = useRef<{ span: Span; s: typeof s } | null>(null);
  if (s.ready) last.current = { span, s };
  const shown = s.ready ? s : last.current?.s ?? null;
  const unit = unitOf(cur);
  const total = shown ? shown.total : span === 'M' ? h.spent : 0;

  let delta = null;
  if (s.ready && s.hasPrev && s.prevTotal > 0) {
    const pct = Math.round(((s.total - s.prevTotal) / s.prevTotal) * 100);
    delta = {
      value: `${Math.abs(pct)}%`,
      good: s.total <= s.prevTotal,
      direction: pct < 0 ? ('down' as const) : pct > 0 ? ('up' as const) : undefined,
      vs: s.def.vs,
      title: `Gastado: ${amount(s.total, cur, fx)} ${unit}. Antes, a esta altura: ${amount(s.prevTotal, cur, fx)} ${unit}`,
    };
  }
  const avail = h.toSpend?.left ?? 0;
  const neg = avail < 0;
  // PRM-13: what's free leads; what went out (in the chosen range) is the context line
  const top = h.toSpend ? (
    <MonthPulse
      label={neg ? (h.space.kind === 'shared' ? 'Se pasan este mes' : 'Te pasás este mes') : h.toSpend.label}
      value={amount(Math.abs(avail), cur, fx)}
      unit={unit}
      negative={neg}
      used={neg ? 1 : h.moneyUsed}
      today={h.monthGone}
      start={h.ends[0]}
      end={h.ends[1]}
      stats={[
        neg ? { label: 'Días que quedan', value: String(h.daysLeft) } : { label: `Por día · ${h.daysLeft === 1 ? 'queda 1' : `quedan ${h.daysLeft}`}`, value: amount(avail / h.daysLeft, cur, fx), unit },
        { label: h.spentPct != null && h.spentPct !== 0 ? <>Gastado · <Delta variant="arrow" value={`${Math.abs(h.spentPct)}%`} tone={h.spentPct < 0 ? 'good' : 'neutral'} direction={h.spentPct < 0 ? 'down' : 'up'} /></> : 'Gastado', value: amount(h.spent, cur, fx), unit },
      ]}
    />
  ) : <BalanceSummary label={s.def.label} value={amount(total, cur, fx)} unit={unit} delta={delta} />;
  // Limits that need a look: stacked rows, calm on purpose (no red, nothing that scolds). Going over reads as a fact.
  const limits = h.attention.length > 0 && (
    <ListGroup
      className="home-limits"
      title="Tus límites"
      action={<a href="#/categorias">Ver todos</a>}
    >
      {h.attention.slice(0, 3).map(({ p, pct, overWeek }) => {
        const c = p.cats[0];
        const over = p.left < 0;
        return (
          <ListRow
            key={p.line.id}
            leading={<Emo e={c.emoji} color={c.color} size={40} />}
            title={c.name}
            detail={over ? `${amount(-p.left, cur, fx)} ${unit} sobre el límite` : pct >= 1 ? 'Llegaste al límite' : `Quedan ${amount(p.left, cur, fx)} ${unit}`}
            value={`${Math.round(pct * 100)}%`}
            valueDetail={overWeek && !over ? 'Ritmo alto esta semana' : undefined}
            below={<Progress value={Math.min(pct, 1)} size="sm" label={`${c.name}: ${Math.round(pct * 100)}% del límite`} />}
            href={`#/categoria/${c.id}`}
            chevron
          />
        );
      })}
    </ListGroup>
  );

  return (
    <>
      {shown || !h.loading ? top : <Loader><SummarySkeleton /></Loader>}
      <SpendChart
        bars={shown?.bars ?? []}
        format={(n) => amount(n, cur, fx)}
        unit={unit}
        ranges={SPANS.map((x) => ({ value: x.value, label: x.label, ariaLabel: x.aria }))}
        range={span}
        onRange={setSpan}
        label={`Gasto, ${s.def.label}`}
        ends={s.def.ends}
      />
      {limits}
    </>
  );
}

/** A merchant's face: its photo, or the emoji of its category on the category color. */
export function MerchantFace({ tx, size }: { tx: Tx; size: number }) {
  const { merchants, categories } = useApp();
  const ph = txPhoto(merchants, tx);
  const cat = categories.find((c) => c.id === tx.category_id);
  return ph ? <img src={ph} alt="" /> : <span style={{ fontSize: size * 0.5 }}>{cat?.emoji || '🛍️'}</span>;
}

export function Home({ open, setOpen, focus }: { open: boolean; setOpen: (v: boolean) => void; focus: number }) {
  const topRef = useRef<HTMLDivElement>(null);
  const h = useHomeSummary();
  const menu = useMenu();
  const pending = usePendingCount();
  if (!h) return <HomeSkeleton />;

  return (
    <div className="home">
      <div className="home-top">
        <HomeHeader
          actions={<HomeHeaderButton icon="plus" label="Nuevo movimiento" onClick={() => { primeKeyboard(); go('/agregar'); }} />}
          center={<button type="button" className="ds-home-header__title" onClick={() => menu?.open()} aria-label={`Espacio ${h.space.name}, abrir menú`}>{h.space.emoji} {h.space.name}</button>}
        >
          <MenuButton
            onClick={() => menu?.open()}
            dot={pending > 0}
            dotLabel={`${pending} ${pending === 1 ? 'pago por confirmar' : 'pagos por confirmar'}`}
          />
        </HomeHeader>
        <div ref={topRef} className="home-summary">
          <SpendOverview h={h} />
        </div>
      </div>

      <TxSheet open={open} setOpen={setOpen} recent={h.recent} topRef={topRef} focus={focus} />
      <KaiButton type="fab" className={open ? 'home-kai is-hidden' : 'home-kai'} onClick={() => openKai()} />
    </div>
  );
}
