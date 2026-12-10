import { CourtWidget, type CourtSession } from "@/components/court-widget";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader, PageHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { formatPeso, formatQty } from "@/lib/format";
import { can, visibleNav } from "@/lib/permissions";
import { getSession } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import {
  Boxes,
  ChevronRight,
  ChartColumn,
  ChefHat,
  Clock,
  Minus,
  PackagePlus,
  ReceiptText,
  RotateCcw,
  ScanBarcode,
  TrendingDown,
  TrendingUp,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";

export const metadata = { title: "Dashboard" };

/** Today's boundaries in Asia/Manila (+08:00, no DST). */
function manilaToday(): { from: string; to: string; label: string } {
  const now = new Date();
  const day = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    dateStyle: "short",
  }).format(now); // YYYY-MM-DD
  return {
    from: `${day}T00:00:00+08:00`,
    to: `${day}T23:59:59.999+08:00`,
    label: day,
  };
}

// Date math kept in module-level plain helpers (not inside the component) so
// the react-hooks purity rule doesn't flag the clock read.
const DAY_MS = 86_400_000;

/** ISO timestamp for the start of the 7-day trend window (6 days ago). */
function weekAgoISO(): string {
  return new Date(Date.now() - 6 * DAY_MS).toISOString();
}

/** The seven Asia/Manila day keys (YYYY-MM-DD) covering the trend window. */
function weekTrendDays(): string[] {
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila", dateStyle: "short" });
  const nowMs = Date.now();
  const days: string[] = [];
  for (let i = 6; i >= 0; i--) days.push(fmt.format(new Date(nowMs - i * DAY_MS)));
  return days;
}

/**
 * Sales total for yesterday up to the same time of day as now, so the hero
 * card compares like with like instead of a part day against a full one.
 */
function yesterdaySoFar(orders: { total: unknown; completed_at: unknown }[]): number {
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila", dateStyle: "short" });
  const cutoff = Date.now() - DAY_MS;
  const yesterday = fmt.format(new Date(cutoff));
  let total = 0;
  for (const o of orders) {
    const at = new Date(o.completed_at as string);
    if (at.getTime() <= cutoff && fmt.format(at) === yesterday) total += Number(o.total);
  }
  return total;
}

/** Date (YYYY-MM-DD) seven days out — the "expiring soon" cutoff. */
function expiryCutoff(): string {
  return new Date(Date.now() + 7 * DAY_MS).toISOString().slice(0, 10);
}

export default async function DashboardPage() {
  const session = await getSession();
  if (!session) redirect("/login");
  const { profile, permissions } = session;
  const c = (p: Parameters<typeof can>[2]) => can(permissions, profile.role, p);

  const hour = Number(
    new Intl.DateTimeFormat("en-PH", {
      timeZone: "Asia/Manila",
      hour: "numeric",
      hour12: false,
    }).format(new Date()),
  );
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";

  // Shortcuts that start a task, then the pages people jump to most. Each one
  // only shows if the user can open its page.
  const navHrefs = new Set(visibleNav(profile.role, permissions).map((n) => n.href));
  const actions: { label: string; href: string; icon: LucideIcon; show: boolean }[] = [
    { label: "Scan & sell", href: "/pos?scan=1", icon: ScanBarcode, show: navHrefs.has("/pos") },
    // Rings up the cashier's previous sale again; the POS skips anything no
    // longer on sale and says so.
    { label: "Repeat last", href: "/pos?repeat=last", icon: RotateCcw, show: navHrefs.has("/pos") },
    { label: "Tabs", href: "/tabs", icon: ReceiptText, show: navHrefs.has("/tabs") },
    {
      label: "Add product",
      href: "/products",
      icon: PackagePlus,
      show: navHrefs.has("/products") && c("catalog.manage"),
    },
    { label: "Kitchen / Bar", href: "/kds", icon: ChefHat, show: navHrefs.has("/kds") },
    { label: "Inventory", href: "/inventory", icon: Boxes, show: navHrefs.has("/inventory") },
    { label: "Reports", href: "/reports", icon: ChartColumn, show: navHrefs.has("/reports") },
    { label: "Shifts", href: "/shifts", icon: Clock, show: navHrefs.has("/shifts") },
  ].filter((a) => a.show);

  // ---------------------------------------------------------------- data
  let sales: {
    gross: number;
    orders: number;
    aov: number;
    cogs: number;
    byMethod: { name: string; amount: number }[];
  } | null = null;
  let openTabs: { id: string; name: string; balance: number }[] = [];
  let lowStock: { id: string; name: string; current_stock: number; reorder_level: number; base_unit: string }[] = [];
  let expiring: { name: string; expires_at: string; qty_remaining: number }[] = [];
  let wasteToday = 0;
  let lowStockCount = 0;
  let topSellers: { name: string; qty: number; revenue: number }[] = [];
  let payables = 0;
  let court: CourtSession | null = null;
  let tabOptions: { id: string; name: string }[] = [];
  let trend: { day: string; total: number }[] = [];
  let yesterdayByNow: number | null = null;

  if (!session.preview) {
    const supabase = await createClient();
    const today = manilaToday();

    // Every query below is independent — none needs another's result — so
    // they're all fired together instead of one-await-at-a-time, which
    // previously serialized up to 7 network round trips before the
    // dashboard (the page every login lands on) could render at all.
    const [salesRes, weekOrdersRes, tabsRes, inventoryRes, topSellersRes, payablesRes, courtRes] =
      await Promise.all([
        c("reports.sales")
          ? Promise.all([
              supabase
                .from("orders")
                .select("id, total, cogs_total")
                .eq("status", "completed")
                .gte("completed_at", today.from)
                .lte("completed_at", today.to),
              supabase
                .from("payments")
                .select("amount, payment_methods(name)")
                .eq("status", "posted")
                .gte("created_at", today.from)
                .lte("created_at", today.to),
            ])
          : Promise.resolve(null),
        c("reports.sales")
          ? supabase
              .from("orders")
              .select("total, completed_at")
              .eq("status", "completed")
              .gte("completed_at", weekAgoISO())
          : Promise.resolve(null),
        c("tabs.manage") || c("orders.view")
          ? Promise.all([
              supabase.from("tabs").select("id, name").eq("status", "open"),
              supabase
                .from("orders")
                .select("tab_id, total, amount_paid")
                .eq("status", "completed")
                .not("tab_id", "is", null)
                .neq("payment_status", "paid"),
            ])
          : Promise.resolve(null),
        c("inventory.view")
          ? Promise.all([
              supabase
                .from("inventory_items")
                .select("id, name, current_stock, reorder_level, base_unit")
                .is("archived_at", null)
                .gt("reorder_level", 0),
              supabase
                .from("inventory_batches")
                .select("expires_at, qty_remaining, inventory_items(name)")
                .gt("qty_remaining", 0)
                .not("expires_at", "is", null)
                .lte("expires_at", expiryCutoff())
                .order("expires_at")
                .limit(8),
              supabase
                .from("waste_records")
                .select("cost")
                .eq("status", "approved")
                .gte("created_at", today.from),
            ])
          : Promise.resolve(null),
        c("reports.sales")
          ? supabase
              .from("order_items")
              .select("product_name, qty, line_total, orders!inner(status, completed_at)")
              .eq("orders.status", "completed")
              .gte("orders.completed_at", today.from)
          : Promise.resolve(null),
        c("purchasing.view")
          ? supabase.from("v_po_payables").select("balance")
          : Promise.resolve(null),
        supabase.from("court_sessions").select("*, tabs(name)").is("ended_at", null).maybeSingle(),
      ]);

    if (salesRes) {
      const [ordersRes, paymentsRes] = salesRes;
      const orders = ordersRes.data ?? [];
      const gross = orders.reduce((s, o) => s + Number(o.total), 0);
      const cogs = orders.reduce((s, o) => s + Number(o.cogs_total), 0);
      const byMethod = new Map<string, number>();
      for (const p of paymentsRes.data ?? []) {
        const name =
          (p.payment_methods as unknown as { name: string } | null)?.name ?? "Other";
        byMethod.set(name, (byMethod.get(name) ?? 0) + Number(p.amount));
      }
      sales = {
        gross,
        orders: orders.length,
        aov: orders.length ? gross / orders.length : 0,
        cogs,
        byMethod: [...byMethod.entries()].map(([name, amount]) => ({ name, amount })),
      };
    }

    if (weekOrdersRes) {
      const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila", dateStyle: "short" });
      const byDay = new Map<string, number>();
      for (const day of weekTrendDays()) byDay.set(day, 0);
      for (const o of weekOrdersRes.data ?? []) {
        const d = fmt.format(new Date(o.completed_at as string));
        if (byDay.has(d)) byDay.set(d, (byDay.get(d) ?? 0) + Number(o.total));
      }
      trend = [...byDay.entries()].map(([day, total]) => ({ day: day.slice(5), total }));
      yesterdayByNow = yesterdaySoFar(weekOrdersRes.data ?? []);
    }

    if (tabsRes) {
      const [{ data: tabs }, { data: tabOrders }] = tabsRes;
      tabOptions = tabs ?? [];
      openTabs = (tabs ?? []).map((t) => ({
        ...t,
        balance: (tabOrders ?? [])
          .filter((o) => o.tab_id === t.id)
          .reduce((s, o) => s + Number(o.total) - Number(o.amount_paid), 0),
      }));
    }

    if (inventoryRes) {
      const [{ data: items }, { data: batches }, { data: waste }] = inventoryRes;
      const low = (items ?? []).filter((i) => Number(i.current_stock) <= Number(i.reorder_level));
      lowStockCount = low.length;
      lowStock = low.slice(0, 8);
      expiring = (batches ?? []).map((b) => ({
        name: (b.inventory_items as unknown as { name: string } | null)?.name ?? "",
        expires_at: b.expires_at as string,
        qty_remaining: Number(b.qty_remaining),
      }));
      wasteToday = (waste ?? []).reduce((s, w) => s + Number(w.cost ?? 0), 0);
    }

    if (topSellersRes) {
      const top = new Map<string, { qty: number; revenue: number }>();
      for (const i of topSellersRes.data ?? []) {
        const t = top.get(i.product_name) ?? { qty: 0, revenue: 0 };
        t.qty += Number(i.qty);
        t.revenue += Number(i.line_total);
        top.set(i.product_name, t);
      }
      topSellers = [...top.entries()]
        .map(([name, v]) => ({ name, ...v }))
        .sort((a, b) => b.revenue - a.revenue)
        .slice(0, 5);
    }

    if (payablesRes) {
      payables = (payablesRes.data ?? []).reduce((s, p) => s + Math.max(0, Number(p.balance)), 0);
    }

    court = (courtRes.data as CourtSession | null) ?? null;
  }

  const maxTrend = Math.max(1, ...trend.map((t) => t.total));

  return (
    <div>
      <PageHeader
        title={`${greeting}, ${profile.full_name.split(" ")[0] || "there"}`}
        description="Here's what's happening at South Point today."
      />

      {sales && (
        <SalesHero
          gross={sales.gross}
          orders={sales.orders}
          aov={sales.aov}
          profit={sales.gross - sales.cogs}
          yesterdayByNow={yesterdayByNow}
        />
      )}

      {actions.length > 0 && (
        <nav
          aria-label="Shortcuts"
          className="mb-6 grid grid-cols-4 gap-2 rounded-(--radius-card) border border-line bg-paper p-2 shadow-(--shadow-card) lg:grid-cols-8"
        >
          {actions.map((a) => (
            <Link
              key={a.label}
              href={a.href}
              className="tap flex flex-col items-center gap-1.5 rounded-xl px-1 py-3 text-center text-xs font-medium text-roast transition-colors hover:bg-court-soft hover:text-court-deep sm:text-sm"
            >
              <a.icon className="size-6 text-court" aria-hidden strokeWidth={1.75} />
              {a.label}
            </Link>
          ))}
        </nav>
      )}

      {c("inventory.view") && (
        <StockLine
          lowStock={lowStock}
          lowStockCount={lowStockCount}
          expiring={expiring}
          wasteToday={wasteToday}
        />
      )}

      <div className="grid gap-4 xl:grid-cols-3">
        <div className="space-y-4 xl:col-span-2">
          {sales && trend.length > 0 && (
            <Card>
              <CardHeader title="Last 7 days" />
              <CardBody>
                <div className="flex h-28 items-end gap-2">
                  {trend.map((t) => (
                    <div key={t.day} className="flex flex-1 flex-col items-center gap-1">
                      <div
                        className="w-full rounded-t-md bg-court/70"
                        style={{ height: `${Math.max(3, (t.total / maxTrend) * 100)}%` }}
                        title={formatPeso(t.total)}
                      />
                      <span className="text-[10px] text-latte">{t.day}</span>
                    </div>
                  ))}
                </div>
              </CardBody>
            </Card>
          )}

          {sales && sales.byMethod.length > 0 && (
            <Card>
              <CardHeader title="Payments today" />
              <CardBody className="flex flex-wrap gap-4">
                {sales.byMethod.map((m) => (
                  <div key={m.name}>
                    <p className="text-xs text-latte">{m.name}</p>
                    <p className="font-semibold text-espresso">{formatPeso(m.amount)}</p>
                  </div>
                ))}
              </CardBody>
            </Card>
          )}

          {topSellers.length > 0 && (
            <Card>
              <CardHeader title="Top sellers today" />
              <CardBody>
                <ul className="space-y-1.5">
                  {topSellers.map((t) => (
                    <li key={t.name} className="flex items-center justify-between text-sm">
                      <span className="text-roast">
                        {t.name} <span className="text-latte">× {formatQty(t.qty)}</span>
                      </span>
                      <span className="font-medium">{formatPeso(t.revenue)}</span>
                    </li>
                  ))}
                </ul>
              </CardBody>
            </Card>
          )}

          {sales && sales.orders === 0 && (
            <EmptyState
              title="No sales yet today"
              description="Completed POS sales will appear here in real numbers, never demo data."
            />
          )}
        </div>

        <div className="space-y-4">
          <CourtWidget
            session={court}
            openTabs={tabOptions}
            canManage={c("court.manage") && !session.preview}
            compact
          />

          {openTabs.length > 0 && (
            <Card>
              <CardHeader title="Open tabs" />
              <CardBody>
                <ul className="space-y-1.5">
                  {openTabs.map((t) => (
                    <li key={t.id} className="flex items-center justify-between text-sm">
                      <span className="text-roast">{t.name}</span>
                      <span className={t.balance > 0 ? "font-medium text-clay" : "text-latte"}>
                        {formatPeso(t.balance)}
                      </span>
                    </li>
                  ))}
                </ul>
              </CardBody>
            </Card>
          )}

          {c("purchasing.view") && payables > 0 && (
            <Card>
              <CardHeader title="Supplier payables" />
              <CardBody>
                <p className="text-2xl font-semibold text-espresso">{formatPeso(payables)}</p>
                <Link href="/purchasing" className="text-sm text-court-deep underline">
                  Review purchase orders
                </Link>
              </CardBody>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}

function SalesHero({
  gross,
  orders,
  aov,
  profit,
  yesterdayByNow,
}: {
  gross: number;
  orders: number;
  aov: number;
  profit: number;
  yesterdayByNow: number | null;
}) {
  const [whole, cents] = formatPeso(gross).split(".");

  // The change is spelled out ("Up", "Down") as well as coloured, so it
  // doesn't rely on colour alone.
  let change: { text: string; icon: LucideIcon } | null = null;
  if (yesterdayByNow !== null && (gross > 0 || yesterdayByNow > 0)) {
    if (yesterdayByNow === 0) {
      change = { text: "No sales by this time yesterday", icon: TrendingUp };
    } else {
      const pct = Math.round(((gross - yesterdayByNow) / yesterdayByNow) * 100);
      change =
        pct > 0
          ? { text: `Up ${pct}% vs. this time yesterday`, icon: TrendingUp }
          : pct < 0
            ? { text: `Down ${Math.abs(pct)}% vs. this time yesterday`, icon: TrendingDown }
            : { text: "Same as this time yesterday", icon: Minus };
    }
  }

  return (
    <section
      aria-label="Today's sales"
      className="relative mb-4 overflow-hidden rounded-(--radius-card) bg-court px-5 py-5 text-cream shadow-(--shadow-card) sm:px-6"
    >
      <div aria-hidden className="pointer-events-none absolute -right-12 -top-16 size-48 rounded-full bg-cream/10" />
      <div aria-hidden className="pointer-events-none absolute -bottom-20 right-16 size-36 rounded-full bg-cream/[0.07]" />

      <p className="relative text-sm font-medium text-cream/85">Today&apos;s sales</p>
      <p className="relative mt-1 font-display font-semibold tracking-tight">
        <span className="text-5xl">{whole}</span>
        {cents && <span className="text-2xl text-cream/80">.{cents}</span>}
      </p>
      {change && (
        <p className="relative mt-1 flex items-center gap-1.5 text-sm text-cream/90">
          <change.icon className="size-4" aria-hidden />
          {change.text}
        </p>
      )}

      <ul className="relative mt-4 flex flex-wrap gap-2 text-sm">
        <HeroChip>{orders === 1 ? "1 order" : `${orders} orders`}</HeroChip>
        <HeroChip>Avg {formatPeso(aov)}</HeroChip>
        <HeroChip>Est. profit {formatPeso(profit)}</HeroChip>
      </ul>
    </section>
  );
}

function HeroChip({ children }: { children: React.ReactNode }) {
  return <li className="rounded-full bg-cream/15 px-3 py-1 font-medium">{children}</li>;
}

/**
 * Stock alerts folded into a single line ("3 items running low ›"). Tapping it
 * opens the list in place, with a link through to Inventory.
 */
function StockLine({
  lowStock,
  lowStockCount,
  expiring,
  wasteToday,
}: {
  lowStock: { id: string; name: string; current_stock: number; reorder_level: number; base_unit: string }[];
  lowStockCount: number;
  expiring: { name: string; expires_at: string; qty_remaining: number }[];
  wasteToday: number;
}) {
  const outCount = lowStock.filter((i) => Number(i.current_stock) <= 0).length;
  const parts: string[] = [];
  if (lowStockCount > 0) {
    parts.push(lowStockCount === 1 ? "1 item running low" : `${lowStockCount} items running low`);
  }
  if (expiring.length > 0) parts.push(`${expiring.length} expiring soon`);
  const healthy = parts.length === 0;

  const row =
    "flex w-full items-center gap-3 rounded-(--radius-card) border border-line bg-paper px-4 py-3 shadow-(--shadow-card)";
  const icon = (
    <span
      className={`grid size-9 shrink-0 place-items-center rounded-full ${
        healthy ? "bg-grass-soft text-grass-deep" : outCount > 0 ? "bg-danger-soft text-danger" : "bg-amber-soft text-amber"
      }`}
    >
      <Boxes className="size-5" aria-hidden />
    </span>
  );
  const subline =
    outCount > 0 || wasteToday > 0 ? (
      <span className="block text-sm text-latte">
        {outCount > 0 && <span className="font-medium text-danger">{outCount} out of stock</span>}
        {outCount > 0 && wasteToday > 0 && " · "}
        {wasteToday > 0 && (
          <>
            Waste today: <span className="font-medium text-danger">{formatPeso(wasteToday)}</span>
          </>
        )}
      </span>
    ) : null;

  if (healthy) {
    return (
      <Link href="/inventory" className={`tap mb-6 ${row} transition-colors hover:border-court`}>
        {icon}
        <span className="flex-1">
          <span className="block font-medium text-roast">Stock levels look healthy</span>
          {subline}
        </span>
        <ChevronRight className="size-5 text-latte" aria-hidden />
      </Link>
    );
  }

  return (
    <details className="group mb-6">
      <summary
        className={`tap ${row} cursor-pointer list-none transition-colors hover:border-court group-open:rounded-b-none [&::-webkit-details-marker]:hidden`}
      >
        {icon}
        <span className="flex-1">
          <span className="block font-medium text-roast">{parts.join(" · ")}</span>
          {subline}
        </span>
        <ChevronRight className="size-5 text-latte transition-transform group-open:rotate-90" aria-hidden />
      </summary>
      <div className="space-y-3 rounded-b-(--radius-card) border border-t-0 border-line bg-paper px-4 py-3 shadow-(--shadow-card)">
        {lowStock.length > 0 && (
          <ul className="space-y-1">
            {lowStock.map((i) => (
              <li key={i.id} className="flex items-center justify-between text-sm">
                <Link href={`/inventory/${i.id}`} className="text-roast hover:text-court-deep">
                  {i.name}
                </Link>
                <Badge tone={Number(i.current_stock) <= 0 ? "danger" : "warning"}>
                  {Number(i.current_stock) <= 0 ? "Out" : `${formatQty(i.current_stock)} ${i.base_unit}`}
                </Badge>
              </li>
            ))}
          </ul>
        )}
        {expiring.length > 0 && (
          <div>
            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-latte">Expiring soon</p>
            <ul className="space-y-1">
              {expiring.map((b, i) => (
                <li key={i} className="flex items-center justify-between text-sm">
                  <span className="text-roast">{b.name}</span>
                  <span className="text-xs text-amber">{b.expires_at}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        <Link href="/inventory" className="inline-block text-sm font-medium text-court-deep underline">
          {lowStockCount > lowStock.length ? `See all ${lowStockCount} in Inventory` : "Open Inventory"}
        </Link>
      </div>
    </details>
  );
}
