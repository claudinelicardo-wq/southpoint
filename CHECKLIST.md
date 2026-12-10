# South Point — Build Checklist

Progress tracker. A box is checked only when the feature works against the database and its
tests/manual QA pass — not merely when the page renders.

## Phase 1 — Foundation
- [x] Next.js 16 scaffold, TS strict, Tailwind 4, git repo
- [x] Supabase client/server/proxy wiring + env configuration (`.env.example`)
- [x] Local Postgres verification harness (`scripts/db.sh`, stub auth schema)
- [x] Migration 0001: profiles, role_permissions, settings, audit_logs, doc_counters, helpers, RLS
- [x] Login page + protected routes + role-aware navigation shell
- [x] Design system (tokens, buttons, inputs, cards, dialogs, tables, badges, alerts, empty states)
- [x] Settings module (business profile, tax, receipt, policies) — owner-gated writes
- [x] Staff management (invite/activate/deactivate, role assignment) — owner-gated
- [x] Audit log viewer (owner)
- [x] DB tests: permissions, audit immutability, settings gating

## Phase 2 — Catalog & inventory
- [x] Migration: units, categories, products, variants, modifiers, inventory items/batches/movements, recipes
- [x] Unit conversion function + validation tests
- [x] Ledger functions: add_stock / consume_stock (FEFO, WAC, negative-stock policy, expired exclusion)
- [x] Menu management UI (prepared items, variants, modifiers, photos)
- [x] Retail products UI (barcode/SKU, linked inventory)
- [x] Ingredients & recipe editor with live cost + margin display
- [x] Opening stock entry; low-stock warnings
- [x] DB tests: conversions, WAC math, FEFO, reconciliation

## Phase 3 — POS
- [x] pos_post_order + pos_complete_sale RPCs (idempotent, server-priced)
- [ ] Tablet-first POS screen (categories, search, tiles, cart, modifiers, notes, discounts)
- [ ] Order types incl. courtside labels; hold/resume; clear
- [ ] Open tabs (create, add orders, partial settle, close, reopen w/ manager auth, transfer/merge)
- [ ] Split payment; payment methods from settings; reference numbers
- [ ] Receipt (58/80mm print CSS), reprint (audited), kitchen ticket print
- [ ] Inventory deduction (retail unit + recipe w/ modifier effects) verified by ledger
- [ ] Order history
- [ ] DB tests: mixed sale, modifier replacement deduction, tab no-double-deduct, split payment,
      duplicate-idempotency, discount math

## Phase 4 — KDS
- [ ] Ticket creation routed by station on sale completion
- [ ] KDS screen with realtime updates, elapsed time, item + ticket status flow
- [ ] Retail-only orders create no tickets

## Phase 5 — Purchasing
- [ ] Suppliers CRUD
- [ ] PO lifecycle (draft→sent→partial→received→closed/cancelled), print view
- [ ] Receiving (partial, cost changes, rejected qty, landed costs) → batches + ledger + WAC
- [ ] Supplier payments, balances, overdue view
- [ ] DB tests: partial receive, WAC update, payable status

## Phase 6 — Operational controls
- [ ] Shift open/close, blind count, variance reason, printable shift report
- [ ] Cash movements (paid in/out)
- [ ] Waste workflow with approval + recipe-ingredient deduction
- [ ] Stock counts (draft→approve→post variance)
- [ ] Production batches (consume ingredients → prepared item stock)
- [ ] Refunds & voids reversing payment/inventory/COGS/loyalty/shift
- [ ] DB tests: shift math, waste, count posting, refund/void reversal, production

## Phase 7 — Accounting & reports
- [x] Report queries (SQL functions, permission-gated) + Manila date presets + custom range
- [x] Sales summary + breakdown by product/category/day/hour/cashier/type/method
- [x] COGS, gross profit, estimated net operating P&L (clearly labeled estimated)
- [x] Inventory valuation (WAC), payables & collections on accounting page
- [x] CSV export + print styles on reports
- [x] Expenses module with approval (migration 0008) — attachments field present
- [x] Reconciliation test (`tests/db/0011_reports.sql`: reports tie to source records)
- [ ] Inventory movement / stock variance report pages (data exists; dedicated views TBD)

## Phase 8 — Customers & loyalty
- [x] Customer profiles, search, add/edit, loyalty balance, manual point adjust
- [x] Loyalty ledger viewer + configurable rules display; redemption at POS (0009); QR token
- [x] Reversal on refund/void (tested in `tests/db/0008_loyalty_court.sql`)

## Phase 9 — Court
- [x] Court status widget (POS + dashboard), sessions with linked tab, history (0010)

## Phase 10 — Production readiness
- [~] RLS / permission audit — enforced in migrations + tested per-suite; a single
      consolidated matrix test is still worth adding
- [x] Calculation audit — WAC, conversions, discounts, refund/void reversal, report
      reconciliation all covered by DB suites
- [~] Concurrency tests — idempotency keys + FOR UPDATE locks in place; explicit
      parallel-deduction test still to add
- [x] Seed-data removal script (`scripts/remove-seed.sql`, tested + idempotent)
- [x] docs/DEPLOYMENT.md (GitHub + Supabase + Vercel + first-owner bootstrap +
      backup/recovery + staff user guide)
- [~] Responsive review — phone/tablet navigation (bottom tab bar) and dashboard done
      (#2–#4); tablet POS and desktop reports still to review
- [x] PWA manifest + install icons — South Point logo as home-screen (192/512 + padded
      maskable), apple-touch and favicon icons (#1)
- [~] Offline — unsent cart survives refresh/crash (localStorage); no service worker, so
      the app itself doesn't load offline

## Phase 11 — Dashboard & mobile polish (Tingi-inspired, Dec 2026)
- [x] App icon: South Point bubble-letter logo on home screens and browser tab (#1)
- [x] Dashboard sales card: today's sales as one hero number with orders, average order
      and est. profit; change vs. the same time yesterday, spelled out Up/Down (#2)
- [x] Dashboard shortcuts with icons, permission-filtered: Scan & sell, Repeat last, Tabs,
      Add product, Kitchen / Bar, Inventory, Reports, Shifts (#2, #5)
- [x] `/pos?scan=1` opens the barcode scanner on arrival (#2)
- [x] Stock alerts folded into one tappable row (low / out / expiring / waste) that
      expands in place, with a link to Inventory (#3)
- [x] Bottom tab bar on phones/tablets: Home, Tabs, raised Sell, Reports, More (opens the
      full menu); slots fall back by permission; hidden on the POS (#4)
- [x] Repeat last order: POS button + dashboard shortcut re-add the cashier's previous
      sale at today's prices, skipping and naming anything no longer on sale (#5)
- [ ] Check on real devices with real data — Repeat last after a real sale; tab bar on an
      iPhone with a home indicator

## External blockers (need owner action)
- [x] Create GitHub repository (`claudinelicardo-wq/southpoint`)
- [ ] Create Supabase cloud project (`supabase login` not done on this machine)
- [x] Create Vercel project — deploys `main` to production and each PR to a preview
