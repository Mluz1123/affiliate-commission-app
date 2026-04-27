import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import {
  Badge,
  BlockStack,
  Card,
  DataTable,
  InlineStack,
  Page,
  Text,
} from "@shopify/polaris";
import { authenticate } from "../shopify.server";
import { boundary } from "@shopify/shopify-app-react-router/server";
import db from "../db.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;

  const [totalSalesCount, salesAggregation, recentSales, affiliateCount] =
    await Promise.all([
      db.referralSale.count({ where: { shop } }),
      db.referralSale.aggregate({
        where: { shop },
        _sum: { orderTotal: true, appServiceFee: true, affiliateCommission: true },
      }),
      db.referralSale.findMany({
        where: { shop },
        orderBy: { createdAt: "desc" },
        take: 10,
        include: { affiliate: { select: { code: true, name: true } } },
      }),
      db.affiliate.count({ where: { shop, isActive: true } }),
    ]);

  return {
    metrics: {
      totalSalesCount,
      totalSalesAmount: salesAggregation._sum.orderTotal || 0,
      totalAppFees: salesAggregation._sum.appServiceFee || 0,
      totalAffiliateCommissions: salesAggregation._sum.affiliateCommission || 0,
      activeAffiliates: affiliateCount,
    },
    recentSales: recentSales.map((sale) => ({
      id: sale.id,
      orderId: sale.orderId,
      orderTotal: sale.orderTotal,
      currency: sale.currency,
      appServiceFee: sale.appServiceFee,
      affiliateCommission: sale.affiliateCommission,
      status: sale.status,
      affiliateCode: sale.affiliate.code,
      affiliateName: sale.affiliate.name,
      createdAt: sale.createdAt.toISOString(),
    })),
  };
};

export default function DashboardPage() {
  const { metrics, recentSales } = useLoaderData<typeof loader>();
  const fmt = (n: number) => `$${n.toFixed(2)} USD`;

  const statusBadge = (status: string) => {
    const tone =
      status === "billed" ? "success" : status === "failed" ? "critical" : "warning";
    const label =
      status === "billed" ? "Facturado" : status === "failed" ? "Fallido" : "Pendiente";
    return <Badge tone={tone}>{label}</Badge>;
  };

  const rows = recentSales.map((sale) => [
    <BlockStack gap="050" key={sale.id}>
      <Text as="span" fontWeight="bold">{sale.affiliateCode}</Text>
      <Text as="span" tone="subdued">{sale.affiliateName}</Text>
    </BlockStack>,
    sale.orderId.split("/").pop() ?? sale.orderId,
    fmt(sale.orderTotal),
    <Text as="span" tone="success" key={`fee-${sale.id}`}>{fmt(sale.appServiceFee)}</Text>,
    fmt(sale.affiliateCommission),
    statusBadge(sale.status),
    new Date(sale.createdAt).toLocaleDateString("es-ES", {
      day: "2-digit", month: "short", year: "numeric",
    }),
  ]);

  return (
    <Page title="Dashboard — Affiliate Commission Engine">
      <BlockStack gap="500">
        <InlineStack gap="400">
          <Card>
            <BlockStack gap="200">
              <Text as="p" tone="subdued">Total Ventas Referidas</Text>
              <Text as="p" variant="headingLg">{metrics.totalSalesCount} ventas</Text>
              <Text as="p" tone="subdued">{fmt(metrics.totalSalesAmount)}</Text>
            </BlockStack>
          </Card>
          <Card>
            <BlockStack gap="200">
              <Text as="p" tone="subdued">Comisiones App (5%)</Text>
              <Text as="p" variant="headingLg">{fmt(metrics.totalAppFees)}</Text>
              <Text as="p" tone="subdued">Tarifa de servicio</Text>
            </BlockStack>
          </Card>
          <Card>
            <BlockStack gap="200">
              <Text as="p" tone="subdued">Comisiones Afiliados</Text>
              <Text as="p" variant="headingLg">{fmt(metrics.totalAffiliateCommissions)}</Text>
              <Text as="p" tone="subdued">{metrics.activeAffiliates} afiliados activos</Text>
            </BlockStack>
          </Card>
        </InlineStack>

        <Card>
          <BlockStack gap="400">
            <Text as="h2" variant="headingMd">Ventas Referidas Recientes</Text>
            {recentSales.length === 0 ? (
              <Text as="p" tone="subdued">
                Sin ventas referidas aún. Las ventas aparecerán aquí cuando un cliente
                compre a través de un enlace de afiliado.
              </Text>
            ) : (
              <DataTable
                columnContentTypes={[
                  "text", "text", "numeric", "numeric", "numeric", "text", "text",
                ]}
                headings={[
                  "Afiliado", "Orden", "Total Venta", "Comisión App",
                  "Comisión Afiliado", "Estado", "Fecha",
                ]}
                rows={rows}
              />
            )}
          </BlockStack>
        </Card>
      </BlockStack>
    </Page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
