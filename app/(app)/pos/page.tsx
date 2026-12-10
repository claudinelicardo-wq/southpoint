import { can } from "@/lib/permissions";
import { getSession } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import type {
  Category,
  InventoryItem,
  ModifierGroup,
  ModifierOption,
  Product,
  ProductVariant,
} from "@/lib/catalog-types";
import { redirect } from "next/navigation";
import { POSScreen, type PaymentMethod, type OpenTab, type CustomerLite } from "./pos-screen";
import type { LastOrder } from "./pos-types";

interface LastOrderRow {
  order_number: string;
  order_items:
    | {
        product_id: string;
        product_name: string;
        variant_id: string | null;
        qty: number | string;
        notes: string | null;
        created_at: string;
        order_item_modifiers: { option_id: string | null }[] | null;
      }[]
    | null;
}

export const metadata = { title: "POS" };

interface CustomerRow {
  id: string;
  full_name: string;
  mobile: string | null;
  loyalty_accounts: { points_balance: number } | null;
}

export default async function POSPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  // The dashboard's "Scan & sell" shortcut links to /pos?scan=1.
  const params = await searchParams;
  const startWithScan = params.scan === "1";
  // ...and "Repeat last" links to /pos?repeat=last.
  const startWithRepeat = params.repeat === "last";
  const session = await getSession();
  if (!session) redirect("/login");
  if (!can(session.permissions, session.profile.role, "pos.sell")) {
    redirect("/dashboard");
  }

  let categories: Category[] = [];
  let products: Product[] = [];
  let variants: ProductVariant[] = [];
  let groups: ModifierGroup[] = [];
  let options: ModifierOption[] = [];
  let productGroups: { product_id: string; group_id: string }[] = [];
  let retailStock: Pick<InventoryItem, "id" | "current_stock" | "barcode">[] = [];
  let paymentMethods: PaymentMethod[] = [];
  let openTabs: OpenTab[] = [];
  let customers: CustomerLite[] = [];
  let shiftId: string | null = null;
  let shiftOpenedAt: string | null = null;
  let taxConfig: Record<string, unknown> = {};
  let loyaltyConfig: Record<string, unknown> = {};
  let gcashQrImage: string | null = null;
  let lastOrder: LastOrder | null = null;

  if (!session.preview) {
    const supabase = await createClient();
    const [c, p, v, g, o, pg, inv, pm, tabs, cust, shift, tax, receipt, loyalty, last] = await Promise.all([
      supabase.from("categories").select("*").is("archived_at", null).order("sort_order"),
      supabase.from("products").select("*").is("archived_at", null).order("name"),
      supabase.from("product_variants").select("*").order("sort_order"),
      supabase.from("modifier_groups").select("*").is("archived_at", null).order("sort_order"),
      supabase.from("modifier_options").select("*").order("sort_order"),
      supabase.from("product_modifier_groups").select("product_id, group_id"),
      supabase
        .from("inventory_items")
        .select("id, current_stock, barcode")
        .eq("inventory_type", "retail"),
      supabase.from("payment_methods").select("*").eq("is_active", true).order("sort_order"),
      supabase.from("tabs").select("id, name").eq("status", "open").order("opened_at"),
      supabase
        .from("customers")
        .select("id, full_name, mobile, loyalty_accounts(points_balance)")
        .is("archived_at", null)
        .order("full_name")
        .limit(500),
      supabase.from("shifts").select("id, opened_at").eq("cashier_id", session.profile.id).eq("status", "open").maybeSingle(),
      supabase.from("settings").select("value").eq("key", "tax").single(),
      supabase.from("settings").select("value").eq("key", "receipt").single(),
      supabase.from("settings").select("value").eq("key", "loyalty").single(),
      supabase
        .from("orders")
        .select(
          "order_number, order_items(product_id, product_name, variant_id, qty, notes, created_at, order_item_modifiers(option_id))",
        )
        .eq("status", "completed")
        .eq("created_by", session.profile.id)
        .order("completed_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);
    categories = c.data ?? [];
    products = p.data ?? [];
    variants = v.data ?? [];
    groups = g.data ?? [];
    options = o.data ?? [];
    productGroups = pg.data ?? [];
    retailStock = inv.data ?? [];
    paymentMethods = pm.data ?? [];
    openTabs = tabs.data ?? [];
    customers = ((cust.data ?? []) as unknown as CustomerRow[]).map((row) => ({
      id: row.id,
      full_name: row.full_name,
      mobile: row.mobile,
      points_balance: Number(row.loyalty_accounts?.points_balance ?? 0),
    }));
    shiftId = shift.data?.id ?? null;
    if (last.data) {
      const row = last.data as unknown as LastOrderRow;
      lastOrder = {
        orderNumber: row.order_number,
        items: [...(row.order_items ?? [])]
          .sort((a, b) => a.created_at.localeCompare(b.created_at))
          .map((i) => ({
            product_id: i.product_id,
            product_name: i.product_name,
            variant_id: i.variant_id,
            qty: Number(i.qty),
            notes: i.notes,
            option_ids: (i.order_item_modifiers ?? [])
              .map((m) => m.option_id)
              .filter((id): id is string => id !== null),
          })),
      };
    }
    shiftOpenedAt = shift.data?.opened_at ?? null;
    taxConfig = (tax.data?.value ?? {}) as Record<string, unknown>;
    loyaltyConfig = (loyalty.data?.value ?? {}) as Record<string, unknown>;
    gcashQrImage = (receipt.data?.value as { gcash_qr_image?: string } | null)
      ?.gcash_qr_image ?? null;
  }

  return (
    <POSScreen
      categories={categories}
      products={products}
      variants={variants}
      groups={groups}
      options={options}
      productGroups={productGroups}
      retailStock={retailStock}
      paymentMethods={paymentMethods}
      openTabs={openTabs}
      customers={customers}
      shiftId={shiftId}
      shiftOpenedAt={shiftOpenedAt}
      taxConfig={taxConfig}
      loyaltyConfig={loyaltyConfig}
      gcashQrImage={gcashQrImage}
      canManualDiscount={can(session.permissions, session.profile.role, "pos.discount.manual")}
      canCreateProduct={can(session.permissions, session.profile.role, "catalog.manage")}
      preview={session.preview}
      startWithScan={startWithScan}
      startWithRepeat={startWithRepeat}
      lastOrder={lastOrder}
    />
  );
}
