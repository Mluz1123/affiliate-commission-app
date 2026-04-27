/**
 * Webhook handler para APP_SUBSCRIPTIONS_UPDATE.
 *
 * Shopify envía este webhook cuando:
 * - El comerciante cambia el capped amount
 * - El estado de la suscripción cambia (activada, cancelada, congelada)
 * - Se alcanza el 90% del capped amount
 */

import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, payload, topic } = await authenticate.webhook(request);

  console.log(`[Webhook] Recibido ${topic} para ${shop}`);

  try {
    const subscription = payload?.app_subscription;

    if (!subscription) {
      console.warn("[Webhook] Payload sin app_subscription");
      return new Response();
    }

    const status = (subscription.status || "unknown").toLowerCase();

    // Actualizar el estado de la suscripción en la BD local
    await db.billingSubscription.updateMany({
      where: { shop },
      data: {
        status,
        updatedAt: new Date(),
      },
    });

    // Registrar en EventLog
    await db.eventLog.create({
      data: {
        shop,
        eventType: "subscription_updated",
        payload: JSON.stringify({
          status,
          adminGraphqlApiId: subscription.admin_graphql_api_id,
        }),
      },
    });

    console.log(
      `[Webhook] Suscripción actualizada para ${shop}: estado=${status}`,
    );
  } catch (error) {
    console.error("[Webhook] Error procesando app_subscriptions/update:", error);
  }

  return new Response();
};
