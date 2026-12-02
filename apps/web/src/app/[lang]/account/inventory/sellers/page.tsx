import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { buildRestockList } from "@cultivanode/shared";
import { PageHeader } from "@/components/ds/page-header";
import { Chip, DataTable, Pill, Section, Stack, StartHere } from "@/components/live/kit";
import { hasLocale } from "@/i18n/config";
import { loadFarmScope } from "@/lib/account/scope";
import { requireAccount } from "@/lib/account/session";
import { naira, num } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { rankSupplierOptions, type SupplierOptionRow } from "@/lib/supplier-ranking";

export const metadata: Metadata = { title: "Compare sellers" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RADII = [25, 50, 100, 250] as const;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

/**
 * Gap 1: sellers for one stock line, ranked with the shared BuyWhatINeedService.
 * Read-only: it shows where to look. Nothing is reserved, added to a cart or ordered.
 */
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ lang: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  const account = await requireAccount(lang);
  const scope = await loadFarmScope(account);
  const sp = await searchParams;
  const itemId = one(sp.item);
  const radius = RADII.find((r) => r === Number(one(sp.radius))) ?? 100;
  const back = { href: `/${lang}/account/inventory`, label: "Inventory" };
  if (!UUID.test(itemId)) {
    return (
      <Stack>
        <PageHeader back={back} title="Compare sellers" />
        <StartHere title="Choose an item from the restock list on the inventory page" />
      </Stack>
    );
  }

  const supabase = await createClient();
  const { data: item } = await supabase.from("farm_inventory").select("*").eq("id", itemId).maybeSingle();
  if (!item || !scope.farmIds.includes(item.farm_id)) notFound();
  const need = buildRestockList([item])[0];
  const needed = need?.toReorderLevel ?? 0;

  const { data, error } = await supabase.rpc("marketplace_supplier_options" as never, {
    p_farm_id: item.farm_id,
    p_query: item.item_name,
    p_radius_km: radius,
  } as never);
  const rows = (error ? [] : (data ?? [])) as SupplierOptionRow[];
  const ranked = rankSupplierOptions({ unit: item.unit, needed }, rows, radius);
  const href = (r: number) => `/${lang}/account/inventory/sellers?item=${item.id}&radius=${r}`;

  return (
    <Stack>
      <PageHeader
        back={back}
        eyebrow={
          <>
            <Chip icon="storefront">{ranked.length} seller{ranked.length === 1 ? "" : "s"} within {radius} km</Chip>
            <Pill tone="neutral">Nothing is ordered</Pill>
          </>
        }
        title={`Sellers for ${item.item_name}`}
        description={
          needed > 0
            ? `You have ${num(Number(item.quantity), 1)} ${item.unit}. ${num(needed, 1)} ${item.unit} brings it back to the reorder level you set.`
            : `Sellers near your farm that list ${item.item_name}.`
        }
      />
      <Section
        title="Ranked sellers"
        icon="storefront"
        action={
          <span className="flex flex-wrap gap-2 text-label-md">
            {RADII.map((r) => (
              <Link key={r} href={href(r)} className={r === radius ? "font-semibold text-primary" : "text-on-surface-variant underline"}>
                {r} km
              </Link>
            ))}
          </span>
        }
      >
        <p className="text-body-sm text-on-surface-variant">
          Ranked by distance from your farm (40 points), price against other offers sold in the same unit (30), seller rating (20) and a verified seller (10).
          This shows where to look, not what to buy. Check the label, the price and the seller before you order.
        </p>
        {error ? (
          <p className="text-body-sm text-on-surface-variant">Sellers could not be loaded just now. Try again in a moment.</p>
        ) : (
          <DataTable
            rows={ranked}
            rowKey={(r) => r.listingId}
            empty={`No active listing within ${radius} km matches "${item.item_name}". Try a wider distance or search the marketplace.`}
            columns={[
              { label: "Score", numeric: true, cell: (r) => r.score },
              { label: "Listing", cell: (r) => <span className="font-medium">{r.title}</span> },
              {
                label: "Seller",
                cell: (r) => (
                  <span className="flex flex-wrap items-center gap-1">
                    {r.sellerName}
                    {r.sellerVerified && <Pill tone="positive" icon="verified">Verified</Pill>}
                    {r.sellerRating > 0 && <Pill tone="neutral" icon="star">{r.sellerRating.toFixed(1)}</Pill>}
                  </span>
                ),
              },
              { label: "Distance", numeric: true, cell: (r) => (r.distanceKm == null ? "—" : `${num(r.distanceKm, 1)} km`) },
              { label: "Price", numeric: true, cell: (r) => `${naira(r.unitPriceKobo)} / ${r.unit}` },
              {
                label: "Stock",
                numeric: true,
                cell: (r) => (
                  <span className="flex flex-col items-end">
                    {num(r.availableQuantity, 1)} {r.unit}
                    {!r.sameUnit && <span className="text-label-sm text-on-surface-variant">different unit from yours</span>}
                    {r.sameUnit && needed > 0 && !r.coversNeed && <span className="text-label-sm text-on-surface-variant">less than you need</span>}
                  </span>
                ),
              },
              {
                label: "",
                cell: (r) => (
                  <Link className="text-primary underline" href={`/${lang}/marketplace/${r.listingId}`}>
                    View lot
                  </Link>
                ),
              },
            ]}
          />
        )}
        <Link className="text-body-sm text-primary underline" href={`/${lang}/marketplace?q=${encodeURIComponent(item.item_name)}`}>
          Search the whole marketplace
        </Link>
      </Section>
    </Stack>
  );
}
