/**
 * Módulo de utilidades para la Billing API de Shopify.
 *
 * Maneja la creación de suscripciones de uso (Usage-Based Subscriptions)
 * y la creación de registros de uso (Usage Records) con reintentos
 * y backoff exponencial para manejar throttling de GraphQL.
 */

import type { AdminApiContext } from "@shopify/shopify-app-react-router/server";
import db from "../db.server";

// --- Constantes ---
const APP_SERVICE_FEE_RATE = parseFloat(process.env.APP_SERVICE_FEE_RATE || "0.05");
const BILLING_CAPPED_AMOUNT = parseFloat(process.env.BILLING_CAPPED_AMOUNT || "100.00");
const MAX_RETRIES = 3;

// --- Tipos ---
interface BillingResult {
  success: boolean;
  confirmationUrl?: string;
  subscriptionId?: string;
  error?: string;
}

interface UsageRecordResult {
  success: boolean;
  usageRecordId?: string;
  error?: string;
}

/**
 * Crea una suscripción de billing basada en uso (Usage-Based) para el comerciante.
 * Se ejecuta al instalar la app o cuando el merchant activa el plan.
 *
 * Usa la mutación `appSubscriptionCreate` con `appUsagePricingDetails`.
 * El cappedAmount es el monto máximo que se puede cobrar en un ciclo de 30 días.
 */
export async function createBillingSubscription(
  admin: AdminApiContext,
  shop: string,
  returnUrl: string,
  cappedAmount?: number,
): Promise<BillingResult> {
  const billingCap = cappedAmount ?? BILLING_CAPPED_AMOUNT;
  try {
    const response = await admin.graphql(
      `#graphql
      mutation appSubscriptionCreate(
        $name: String!,
        $returnUrl: URL!,
        $lineItems: [AppSubscriptionLineItemInput!]!,
        $test: Boolean
      ) {
        appSubscriptionCreate(
          name: $name,
          returnUrl: $returnUrl,
          lineItems: $lineItems,
          test: $test
        ) {
          confirmationUrl
          appSubscription {
            id
            status
            lineItems {
              id
            }
          }
          userErrors {
            field
            message
          }
        }
      }`,
      {
        variables: {
          name: "Affiliate Commission Engine - Plan de Uso",
          returnUrl,
          test: process.env.NODE_ENV !== "production",
          lineItems: [
            {
              plan: {
                appUsagePricingDetails: {
                  terms: `Tarifa de servicio del ${APP_SERVICE_FEE_RATE * 100}% sobre cada venta referida procesada a través del sistema de afiliados`,
                  cappedAmount: {
                    amount: billingCap,
                    currencyCode: "USD",
                  },
                },
              },
            },
          ],
        },
      },
    );

    const data = await response.json();
    const result = data.data?.appSubscriptionCreate;

    if (result?.userErrors?.length > 0) {
      console.error("[Billing] Errores al crear suscripción:", result.userErrors);
      return {
        success: false,
        error: result.userErrors.map((e: { message: string }) => e.message).join(", "),
      };
    }

    const subscription = result?.appSubscription;
    if (subscription) {
      // Guardar la suscripción en la BD local
      await db.billingSubscription.upsert({
        where: { shop },
        update: {
          subscriptionId: subscription.id,
          subscriptionLineItemId: subscription.lineItems[0]?.id || "",
          status: subscription.status.toLowerCase(),
          cappedAmount: billingCap,
        },
        create: {
          shop,
          subscriptionId: subscription.id,
          subscriptionLineItemId: subscription.lineItems[0]?.id || "",
          status: subscription.status.toLowerCase(),
          cappedAmount: billingCap,
        },
      });

      await db.eventLog.create({
        data: {
          shop,
          eventType: "billing_subscription_created",
          payload: JSON.stringify({ subscriptionId: subscription.id }),
        },
      });
    }

    return {
      success: true,
      confirmationUrl: result?.confirmationUrl || undefined,
      subscriptionId: subscription?.id,
    };
  } catch (error) {
    console.error("[Billing] Error inesperado creando suscripción:", error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "Error desconocido",
    };
  }
}

/**
 * Crea un UsageRecord (cargo de uso) para una venta referida.
 *
 * Calcula el 5% del total de la venta y lo registra como cargo.
 * Usa idempotencyKey para prevenir cargos duplicados.
 * Implementa reintentos con backoff exponencial para throttling.
 */
export async function createUsageRecord(
  admin: AdminApiContext,
  subscriptionLineItemId: string,
  saleAmount: number,
  orderId: string,
  shop: string,
): Promise<UsageRecordResult> {
  const serviceFee = parseFloat((saleAmount * APP_SERVICE_FEE_RATE).toFixed(2));
  const idempotencyKey = `usage-${shop}-${orderId}`;

  return withRetry(async () => {
    const response = await admin.graphql(
      `#graphql
      mutation appUsageRecordCreate(
        $subscriptionLineItemId: ID!,
        $description: String!,
        $price: MoneyInput!,
        $idempotencyKey: String
      ) {
        appUsageRecordCreate(
          subscriptionLineItemId: $subscriptionLineItemId,
          description: $description,
          price: $price,
          idempotencyKey: $idempotencyKey
        ) {
          appUsageRecord {
            id
          }
          userErrors {
            field
            message
          }
        }
      }`,
      {
        variables: {
          subscriptionLineItemId,
          description: `Tarifa de servicio ${APP_SERVICE_FEE_RATE * 100}% sobre venta referida (Orden: ${orderId}) — $${saleAmount.toFixed(2)} × ${APP_SERVICE_FEE_RATE * 100}% = $${serviceFee.toFixed(2)}`,
          price: {
            amount: serviceFee,
            currencyCode: "USD",
          },
          idempotencyKey,
        },
      },
    );

    const data = await response.json();
    const result = data.data?.appUsageRecordCreate;

    if (result?.userErrors?.length > 0) {
      const errorMessages = result.userErrors
        .map((e: { message: string }) => e.message)
        .join(", ");
      console.error("[Billing] Errores en UsageRecord:", errorMessages);

      // Si el error es por capped amount excedido, no reintentar
      if (errorMessages.includes("capped")) {
        return {
          success: false,
          error: `Monto máximo excedido: ${errorMessages}`,
        };
      }

      throw new Error(errorMessages); // Forzar reintento
    }

    const usageRecordId = result?.appUsageRecord?.id;

    await db.eventLog.create({
      data: {
        shop,
        eventType: "billing_created",
        payload: JSON.stringify({ usageRecordId, orderId, serviceFee }),
        idempotencyKey,
      },
    });

    return { success: true, usageRecordId };
  }, MAX_RETRIES);
}

/**
 * Consulta el estado actual de la suscripción de billing de la tienda.
 */
export async function getActiveSubscription(
  admin: AdminApiContext,
): Promise<{ id: string; status: string; lineItemId: string; cappedAmount: number } | null> {
  try {
    const response = await admin.graphql(
      `#graphql
      query {
        currentAppInstallation {
          activeSubscriptions {
            id
            status
            lineItems {
              id
              plan {
                pricingDetails {
                  ... on AppUsagePricing {
                    cappedAmount { amount }
                    terms
                  }
                }
              }
            }
          }
        }
      }`,
    );

    const data = await response.json();
    const subscriptions =
      data.data?.currentAppInstallation?.activeSubscriptions || [];

    if (subscriptions.length === 0) return null;

    const sub = subscriptions[0];
    return {
      id: sub.id,
      status: sub.status,
      lineItemId: sub.lineItems?.[0]?.id || "",
      cappedAmount: parseFloat(
        sub.lineItems?.[0]?.plan?.pricingDetails?.cappedAmount?.amount || "100",
      ),
    };
  } catch (error) {
    console.error("[Billing] Error consultando suscripción:", error);
    return null;
  }
}

// --- Utilidades internas ---

/**
 * Ejecuta una función con reintentos y backoff exponencial.
 * Maneja throttling de la API GraphQL de Shopify.
 */
async function withRetry<T>(
  fn: () => Promise<T>,
  maxRetries: number,
): Promise<T> {
  let lastError: Error | undefined;

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
      console.warn(
        `[Billing] Intento ${attempt + 1}/${maxRetries} fallido:`,
        lastError.message,
      );

      if (attempt < maxRetries - 1) {
        // Backoff exponencial con jitter aleatorio
        const baseDelay = Math.pow(2, attempt) * 1000;
        const jitter = Math.random() * 500;
        const delay = baseDelay + jitter;
        console.log(`[Billing] Reintentando en ${Math.round(delay)}ms...`);
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
  }

  throw lastError || new Error("Reintentos máximos excedidos");
}
