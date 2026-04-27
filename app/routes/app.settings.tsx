import { useEffect, useState } from "react";
import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import {
  Badge,
  BlockStack,
  Button,
  Card,
  InlineStack,
  Page,
  Text,
  TextField,
} from "@shopify/polaris";
import { authenticate } from "../shopify.server";
import { boundary } from "@shopify/shopify-app-react-router/server";
import db from "../db.server";
import {
  createBillingSubscription,
  getActiveSubscription,
} from "../.server/billing";
import { ensurePixelActive } from "../.server/pixel";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const shop = session.shop;

  const activeSubscription = await getActiveSubscription(admin);

  const localSubscription = await db.billingSubscription.findUnique({
    where: { shop },
  });

  const url = new URL(request.url);
  const billingAccepted = url.searchParams.get("billing") === "accepted";

  if (billingAccepted && activeSubscription) {
    await db.billingSubscription.upsert({
      where: { shop },
      update: {
        subscriptionId: activeSubscription.id,
        subscriptionLineItemId: activeSubscription.lineItemId,
        status: activeSubscription.status.toLowerCase(),
        cappedAmount: activeSubscription.cappedAmount,
      },
      create: {
        shop,
        subscriptionId: activeSubscription.id,
        subscriptionLineItemId: activeSubscription.lineItemId,
        status: activeSubscription.status.toLowerCase(),
        cappedAmount: activeSubscription.cappedAmount,
      },
    });
  }

  if (activeSubscription?.status === "ACTIVE") {
    await ensurePixelActive(admin);
  }

  return {
    shop,
    billing: {
      isActive: activeSubscription?.status === "ACTIVE",
      status:
        activeSubscription?.status ||
        localSubscription?.status ||
        "inactive",
      cappedAmount:
        activeSubscription?.cappedAmount ||
        localSubscription?.cappedAmount ||
        100,
      subscriptionId:
        activeSubscription?.id ||
        localSubscription?.subscriptionId ||
        null,
    },
    serviceFeeRate:
      parseFloat(process.env.APP_SERVICE_FEE_RATE || "0.05") * 100,
    billingAccepted,
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const shop = session.shop;
  const formData = await request.formData();
  const intent = formData.get("intent") as string;

  if (intent === "activate_billing") {
    const appUrl = process.env.SHOPIFY_APP_URL || "";
    const returnUrl = `${appUrl}/app/settings?billing=accepted`;

    const rawCap = parseFloat(formData.get("cappedAmount") as string);
    const cappedAmount = !isNaN(rawCap) && rawCap > 0 ? rawCap : undefined;

    const result = await createBillingSubscription(admin, shop, returnUrl, cappedAmount);

    if (result.success && result.confirmationUrl) {
      return { redirect: result.confirmationUrl };
    }

    return { error: result.error || "Error al crear la suscripción de billing." };
  }

  if (intent === "activate_pixel") {
    const result = await ensurePixelActive(admin);
    if (result.success) {
      return { success: true, message: "Web Pixel activado correctamente." };
    }
    return { error: result.error || "Error al activar el Web Pixel." };
  }

  return { error: "Acción no válida." };
};

export default function SettingsPage() {
  const { billing, serviceFeeRate, billingAccepted } =
    useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const shopify = useAppBridge();

  const isSubmitting = fetcher.state !== "idle";
  const [cappedAmount, setCappedAmount] = useState(
    String(billing.cappedAmount ?? 100),
  );

  useEffect(() => {
    if (billingAccepted && billing.isActive) {
      shopify.toast.show("¡Plan de billing activado exitosamente!");
    }
  }, [billingAccepted, billing.isActive, shopify]);

  useEffect(() => {
    if (fetcher.data && "redirect" in fetcher.data && fetcher.data.redirect) {
      open(fetcher.data.redirect as string, "_top");
    }
    if (fetcher.data && "success" in fetcher.data) {
      shopify.toast.show(
        (fetcher.data as { message?: string }).message || "Operación exitosa",
      );
    }
    if (fetcher.data && "error" in fetcher.data) {
      shopify.toast.show(fetcher.data.error as string, { isError: true });
    }
  }, [fetcher.data, shopify]);

  const submit = (intent: string) => {
    const formData = new FormData();
    formData.set("intent", intent);
    if (intent === "activate_billing") {
      formData.set("cappedAmount", cappedAmount);
    }
    fetcher.submit(formData, { method: "POST" });
  };

  return (
    <Page title="Configuración">
      <BlockStack gap="500">
        <Card>
          <BlockStack gap="400">
            <Text as="h2" variant="headingMd">
              Plan de Facturación (Billing)
            </Text>
            <InlineStack gap="300" blockAlign="center">
              <Text as="span">Estado del Plan:</Text>
              <Badge tone={billing.isActive ? "success" : "warning"}>
                {billing.isActive ? "Activo" : "Inactivo"}
              </Badge>
            </InlineStack>
            {billing.isActive ? (
              <BlockStack gap="200">
                <Text as="p">
                  <Text as="span" fontWeight="semibold">
                    Monto máximo mensual:
                  </Text>{" "}
                  ${billing.cappedAmount.toFixed(2)} USD
                </Text>
                <Text as="p">
                  <Text as="span" fontWeight="semibold">
                    Tarifa de servicio:
                  </Text>{" "}
                  {serviceFeeRate}% por venta referida
                </Text>
                <Text as="p" tone="subdued">
                  Se cobra automáticamente el {serviceFeeRate}% del total de
                  cada venta procesada a través del sistema de afiliados, hasta
                  alcanzar el monto máximo mensual.
                </Text>
              </BlockStack>
            ) : (
              <BlockStack gap="400">
                <Text as="p">
                  Para comenzar a usar el sistema de afiliados, activa el plan
                  de uso. Se cobrará una tarifa de servicio del {serviceFeeRate}
                  % sobre cada venta referida.
                </Text>
                <TextField
                  label="Monto máximo mensual (USD)"
                  value={cappedAmount}
                  onChange={setCappedAmount}
                  type="number"
                  prefix="$"
                  suffix="USD"
                  min="1"
                  autoComplete="off"
                  helpText="Límite máximo que se puede cobrar por ciclo de 30 días."
                />
                <Button
                  variant="primary"
                  onClick={() => submit("activate_billing")}
                  loading={isSubmitting}
                >
                  Activar Plan de Uso
                </Button>
              </BlockStack>
            )}
          </BlockStack>
        </Card>

        <Card>
          <BlockStack gap="400">
            <Text as="h2" variant="headingMd">Web Pixel de Tracking</Text>
            <Text as="p">
              El Web Pixel rastrea automáticamente las conversiones de afiliados
              cuando un cliente completa una compra. Se activa automáticamente
              al activar el plan de billing.
            </Text>
            <Button
              onClick={() => submit("activate_pixel")}
              loading={isSubmitting}
            >
              Reactivar Web Pixel
            </Button>
          </BlockStack>
        </Card>

        <Card>
          <BlockStack gap="400">
            <Text as="h2" variant="headingMd">Cómo Funciona</Text>
            <BlockStack gap="300">
              <BlockStack gap="100">
                <Text as="p" fontWeight="semibold">1. Crear Afiliados</Text>
                <Text as="p" tone="subdued">
                  Ve a la sección &quot;Afiliados&quot; y crea códigos únicos para cada
                  afiliado.
                </Text>
              </BlockStack>
              <BlockStack gap="100">
                <Text as="p" fontWeight="semibold">2. Compartir Enlaces</Text>
                <Text as="p" tone="subdued">
                  Los afiliados comparten su enlace:{" "}
                  tutienda.myshopify.com?ref=CODIGO
                </Text>
              </BlockStack>
              <BlockStack gap="100">
                <Text as="p" fontWeight="semibold">3. Tracking Automático</Text>
                <Text as="p" tone="subdued">
                  Cuando un cliente compra a través de un enlace de afiliado, el
                  sistema registra la venta y calcula las comisiones
                  automáticamente.
                </Text>
              </BlockStack>
            </BlockStack>
          </BlockStack>
        </Card>
      </BlockStack>
    </Page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
