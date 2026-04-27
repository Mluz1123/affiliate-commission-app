import { useEffect, useState } from "react";
import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import { useFetcher, useLoaderData, useNavigate } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import {
  Badge,
  BlockStack,
  Button,
  Card,
  DataTable,
  FormLayout,
  InlineStack,
  Page,
  Text,
  TextField,
} from "@shopify/polaris";
import { authenticate } from "../shopify.server";
import { boundary } from "@shopify/shopify-app-react-router/server";
import db from "../db.server";

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const affiliateId = params.id;

  if (!affiliateId) {
    throw new Response("ID de afiliado requerido", { status: 400 });
  }

  const affiliate = await db.affiliate.findFirst({
    where: { id: affiliateId, shop },
  });

  if (!affiliate) {
    throw new Response("Afiliado no encontrado", { status: 404 });
  }

  const sales = await db.referralSale.findMany({
    where: { affiliateId, shop },
    orderBy: { createdAt: "desc" },
    take: 50,
  });

  const salesAggregation = await db.referralSale.aggregate({
    where: { affiliateId, shop },
    _sum: {
      orderTotal: true,
      affiliateCommission: true,
      appServiceFee: true,
    },
    _count: true,
  });

  return {
    affiliate: {
      id: affiliate.id,
      code: affiliate.code,
      name: affiliate.name,
      email: affiliate.email,
      commissionRate: affiliate.commissionRate,
      isActive: affiliate.isActive,
    },
    stats: {
      totalSales: salesAggregation._count,
      totalSalesAmount: salesAggregation._sum.orderTotal || 0,
      totalCommission: salesAggregation._sum.affiliateCommission || 0,
      totalAppFees: salesAggregation._sum.appServiceFee || 0,
    },
    sales: sales.map((s) => ({
      id: s.id,
      orderId: s.orderId,
      orderTotal: s.orderTotal,
      currency: s.currency,
      affiliateCommission: s.affiliateCommission,
      appServiceFee: s.appServiceFee,
      status: s.status,
      createdAt: s.createdAt.toISOString(),
    })),
    referralLink: `https://${shop}?ref=${affiliate.code}`,
  };
};

export const action = async ({ request, params }: ActionFunctionArgs) => {
  await authenticate.admin(request);
  const affiliateId = params.id;
  const formData = await request.formData();
  const intent = formData.get("intent") as string;

  if (intent === "update") {
    const name = (formData.get("name") as string || "").trim();
    const email = (formData.get("email") as string || "").trim() || null;
    const commissionRate =
      parseFloat(formData.get("commissionRate") as string) || 5.0;

    if (!name) return { error: "El nombre es obligatorio." };
    if (commissionRate < 0 || commissionRate > 100) {
      return { error: "La comisión debe estar entre 0% y 100%." };
    }

    await db.affiliate.update({
      where: { id: affiliateId },
      data: { name, email, commissionRate },
    });

    return { success: true, message: "Afiliado actualizado exitosamente." };
  }

  return { error: "Acción no válida." };
};

export default function AffiliateDetailPage() {
  const { affiliate, stats, sales, referralLink } =
    useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const shopify = useAppBridge();
  const navigate = useNavigate();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(affiliate.name);
  const [email, setEmail] = useState(affiliate.email || "");
  const [commissionRate, setCommissionRate] = useState(
    String(affiliate.commissionRate),
  );

  const isSubmitting = fetcher.state !== "idle";

  useEffect(() => {
    if (fetcher.data && "success" in fetcher.data && fetcher.data.success) {
      shopify.toast.show(fetcher.data.message || "Actualizado");
      setEditing(false);
    }
    if (fetcher.data && "error" in fetcher.data && fetcher.data.error) {
      shopify.toast.show(fetcher.data.error, { isError: true });
    }
  }, [fetcher.data, shopify]);

  const fmt = (n: number) => `$${n.toFixed(2)} USD`;

  const handleEdit = () => {
    setName(affiliate.name);
    setEmail(affiliate.email || "");
    setCommissionRate(String(affiliate.commissionRate));
    setEditing(true);
  };

  const handleSave = () => {
    const formData = new FormData();
    formData.set("intent", "update");
    formData.set("name", name);
    formData.set("email", email);
    formData.set("commissionRate", commissionRate);
    fetcher.submit(formData, { method: "POST" });
  };

  const salesRows = sales.map((sale) => [
    sale.orderId.split("/").pop() ?? sale.orderId,
    fmt(sale.orderTotal),
    fmt(sale.affiliateCommission),
    <Badge
      key={sale.id}
      tone={
        sale.status === "billed"
          ? "success"
          : sale.status === "failed"
            ? "critical"
            : "warning"
      }
    >
      {sale.status === "billed"
        ? "Facturado"
        : sale.status === "failed"
          ? "Fallido"
          : "Pendiente"}
    </Badge>,
    new Date(sale.createdAt).toLocaleDateString("es-ES", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    }),
  ]);

  return (
    <Page
      title={`Afiliado: ${affiliate.name}`}
      backAction={{
        content: "Afiliados",
        onAction: () => navigate("/app/affiliates"),
      }}
      primaryAction={
        !editing ? { content: "Editar", onAction: handleEdit } : undefined
      }
    >
      <BlockStack gap="500">
        <InlineStack gap="400">
          <Card>
            <BlockStack gap="200">
              <Text as="p" tone="subdued">Total Ventas</Text>
              <Text as="p" variant="headingLg">{stats.totalSales} ventas</Text>
              <Text as="p" tone="subdued">{fmt(stats.totalSalesAmount)}</Text>
            </BlockStack>
          </Card>
          <Card>
            <BlockStack gap="200">
              <Text as="p" tone="subdued">Comisión Acumulada</Text>
              <Text as="p" variant="headingLg">{fmt(stats.totalCommission)}</Text>
            </BlockStack>
          </Card>
          <Card>
            <BlockStack gap="200">
              <Text as="p" tone="subdued">Tarifa App Acumulada</Text>
              <Text as="p" variant="headingLg">{fmt(stats.totalAppFees)}</Text>
            </BlockStack>
          </Card>
        </InlineStack>

        <Card>
          <BlockStack gap="300">
            <Text as="h2" variant="headingMd">Enlace de Referido</Text>
            <InlineStack gap="300" blockAlign="center">
              <div style={{ flex: 1 }}>
                <TextField
                  label="Enlace de referido"
                  labelHidden
                  value={referralLink}
                  readOnly
                  autoComplete="off"
                />
              </div>
              <Button
                onClick={() => {
                  navigator.clipboard.writeText(referralLink);
                  shopify.toast.show("Enlace copiado al portapapeles");
                }}
              >
                Copiar
              </Button>
            </InlineStack>
          </BlockStack>
        </Card>

        <Card>
          <BlockStack gap="400">
            <Text as="h2" variant="headingMd">Datos del Afiliado</Text>
            {!editing ? (
              <BlockStack gap="300">
                <InlineStack gap="400">
                  <Text as="span" tone="subdued">Código:</Text>
                  <Text as="span" fontWeight="bold">{affiliate.code}</Text>
                </InlineStack>
                <InlineStack gap="400">
                  <Text as="span" tone="subdued">Nombre:</Text>
                  <Text as="span">{affiliate.name}</Text>
                </InlineStack>
                <InlineStack gap="400">
                  <Text as="span" tone="subdued">Email:</Text>
                  <Text as="span">{affiliate.email || "—"}</Text>
                </InlineStack>
                <InlineStack gap="400">
                  <Text as="span" tone="subdued">Comisión:</Text>
                  <Text as="span">{affiliate.commissionRate}%</Text>
                </InlineStack>
                <InlineStack gap="400">
                  <Text as="span" tone="subdued">Estado:</Text>
                  <Badge tone={affiliate.isActive ? "success" : "critical"}>
                    {affiliate.isActive ? "Activo" : "Inactivo"}
                  </Badge>
                </InlineStack>
              </BlockStack>
            ) : (
              <FormLayout>
                <TextField
                  label="Nombre *"
                  value={name}
                  onChange={setName}
                  autoComplete="off"
                />
                <TextField
                  label="Email"
                  value={email}
                  onChange={setEmail}
                  type="email"
                  autoComplete="email"
                />
                <TextField
                  label="Porcentaje de Comisión"
                  value={commissionRate}
                  onChange={setCommissionRate}
                  type="number"
                  suffix="%"
                  autoComplete="off"
                />
                <InlineStack gap="300">
                  <Button
                    variant="primary"
                    onClick={handleSave}
                    loading={isSubmitting}
                  >
                    Guardar Cambios
                  </Button>
                  <Button
                    onClick={() => setEditing(false)}
                    disabled={isSubmitting}
                  >
                    Cancelar
                  </Button>
                </InlineStack>
              </FormLayout>
            )}
          </BlockStack>
        </Card>

        <Card>
          <BlockStack gap="400">
            <Text as="h2" variant="headingMd">
              Historial de Ventas Referidas
            </Text>
            {sales.length === 0 ? (
              <Text as="p" tone="subdued">
                Este afiliado aún no tiene ventas registradas.
              </Text>
            ) : (
              <DataTable
                columnContentTypes={[
                  "text",
                  "numeric",
                  "numeric",
                  "text",
                  "text",
                ]}
                headings={[
                  "Orden",
                  "Total",
                  "Comisión",
                  "Estado",
                  "Fecha",
                ]}
                rows={salesRows}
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
