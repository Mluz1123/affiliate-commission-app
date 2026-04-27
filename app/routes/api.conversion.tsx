/**
 * Endpoint del App Proxy para recibir conversiones del Web Pixel.
 *
 * Ruta pública: POST https://{shop}.myshopify.com/apps/affiliate-tracker/api/conversion
 * Autenticado vía firma del App Proxy de Shopify.
 *
 * Flujo:
 * 1. Autenticar request vía App Proxy (Shopify verifica la firma)
 * 2. Validar y sanitizar payload
 * 3. Verificar idempotencia (prevenir procesamiento duplicado)
 * 4. Buscar afiliado en la BD
 * 5. Calcular comisiones (5% app, X% afiliado)
 * 6. Crear ReferralSale en la BD
 * 7. Crear UsageRecord (cargo de billing) con reintentos
 * 8. Registrar en EventLog para auditoría
 */

import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { createUsageRecord } from "../.server/billing";

function corsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get("Origin") || "";
  const allowed = origin.endsWith(".myshopify.com") || origin.endsWith(".shopify.com");
  return {
    "Access-Control-Allow-Origin": allowed ? origin : "",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
  };
}

// Maneja el preflight OPTIONS que el navegador envía antes del POST cross-origin
export const loader = async ({ request }: LoaderFunctionArgs) => {
  return new Response(null, {
    status: request.method === "OPTIONS" ? 204 : 405,
    headers: corsHeaders(request),
  });
};

const APP_SERVICE_FEE_RATE = parseFloat(
  process.env.APP_SERVICE_FEE_RATE || "0.05",
);

export const action = async ({ request }: ActionFunctionArgs) => {
  console.log("[Conversion API] Petición recibida en /api/conversion");
  console.log("[Conversion API] Método:", request.method, "URL:", request.url);
  const cors = corsHeaders(request);

  // 1. Autenticar vía App Proxy (verifica firma de Shopify)
  let sessionData;
  try {
    sessionData = await authenticate.public.appProxy(request);
    console.log("[Conversion API] Autenticación de App Proxy exitosa");
  } catch (e) {
    if (process.env.NODE_ENV === "production") {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { "Content-Type": "application/json", ...cors },
      });
    }
    console.warn("[Conversion API] Auth App Proxy omitida en dev (el pixel envía directo al tunnel)");
  }

  const { session, admin } = sessionData || { session: null, admin: null };

  const payload = await request.clone().json();
  const shop = session?.shop || payload.shop;

  if (!shop) {
    return new Response(
      JSON.stringify({ error: "Missing shop" }),
      { status: 400, headers: { "Content-Type": "application/json", ...cors } },
    );
  }

  try {
    // 2. Parsear y validar payload
    const body = await request.json();
    const { affiliateCode, orderId, orderTotal, currency, checkoutToken } = body;

    // Validación estricta de inputs
    if (!affiliateCode || typeof affiliateCode !== "string") {
      return jsonResponse({ error: "affiliateCode es requerido" }, 400, cors);
    }
    if (!orderId || typeof orderId !== "string") {
      return jsonResponse({ error: "orderId es requerido" }, 400, cors);
    }
    if (!orderTotal || typeof orderTotal !== "number" || orderTotal <= 0) {
      return jsonResponse({ error: "orderTotal debe ser un número positivo" }, 400, cors);
    }

    // Sanitizar el código del afiliado
    const sanitizedCode = affiliateCode.trim().toUpperCase();
    if (!/^[A-Z0-9_-]{2,50}$/.test(sanitizedCode)) {
      return jsonResponse({ error: "Código de afiliado inválido" }, 400, cors);
    }

    // Sanitizar el total de la orden (máximo 2 decimales)
    const sanitizedTotal = parseFloat(orderTotal.toFixed(2));

    // 3. Log del evento recibido
    await db.eventLog.create({
      data: {
        shop,
        eventType: "conversion_received",
        payload: JSON.stringify({
          affiliateCode: sanitizedCode,
          orderId,
          orderTotal: sanitizedTotal,
          currency: currency || "USD",
          checkoutToken,
        }),
        idempotencyKey: `conv-${shop}-${orderId}`,
      },
    });

    // 4. Verificar idempotencia — prevenir procesamiento duplicado
    const existingSale = await db.referralSale.findUnique({
      where: { shop_orderId: { shop, orderId } },
    });

    if (existingSale) {
      console.log(`[Conversion] Orden ${orderId} ya procesada para ${shop}`);
      return jsonResponse({
        status: "already_processed",
        saleId: existingSale.id,
      }, 200, cors);
    }

    // 5. Buscar afiliado
    const affiliate = await db.affiliate.findUnique({
      where: { shop_code: { shop, code: sanitizedCode } },
    });

    if (!affiliate) {
      console.warn(
        `[Conversion] Afiliado "${sanitizedCode}" no encontrado para ${shop}`,
      );
      return jsonResponse({ error: "Afiliado no encontrado" }, 404, cors);
    }

    if (!affiliate.isActive) {
      console.warn(
        `[Conversion] Afiliado "${sanitizedCode}" está inactivo para ${shop}`,
      );
      return jsonResponse({ error: "Afiliado inactivo" }, 403, cors);
    }

    // 6. Calcular comisiones
    const appServiceFee = parseFloat(
      (sanitizedTotal * APP_SERVICE_FEE_RATE).toFixed(2),
    );
    const affiliateCommission = parseFloat(
      (sanitizedTotal * (affiliate.commissionRate / 100)).toFixed(2),
    );
    const idempotencyKey = `sale-${shop}-${orderId}`;

    // 7. Crear ReferralSale
    const sale = await db.referralSale.create({
      data: {
        shop,
        affiliateId: affiliate.id,
        orderId,
        orderTotal: sanitizedTotal,
        currency: currency || "USD",
        affiliateCommission,
        appServiceFee,
        idempotencyKey,
        status: "pending",
      },
    });

    console.log(
      `[Conversion] Venta registrada: ${sale.id} | Afiliado: ${sanitizedCode} | Total: $${sanitizedTotal} | Fee: $${appServiceFee}`,
    );

    // 8. Crear UsageRecord (cargo de billing) con reintentos
    let billingStatus = "pending";

    try {
      const subscription = await db.billingSubscription.findUnique({
        where: { shop },
      });

      if (subscription && subscription.status === "active" && admin) {
        const usageResult = await createUsageRecord(
          admin,
          subscription.subscriptionLineItemId,
          sanitizedTotal,
          orderId,
          shop,
        );

        if (usageResult.success) {
          billingStatus = "billed";
          await db.referralSale.update({
            where: { id: sale.id },
            data: {
              status: "billed",
              usageRecordId: usageResult.usageRecordId,
            },
          });
        } else {
          billingStatus = "failed";
          await db.referralSale.update({
            where: { id: sale.id },
            data: { status: "failed" },
          });
        }
      } else {
        console.warn(
          `[Conversion] Sin suscripción activa de billing para ${shop}`,
        );
      }
    } catch (billingError) {
      console.error("[Conversion] Error en billing:", billingError);
      billingStatus = "failed";

      await db.referralSale.update({
        where: { id: sale.id },
        data: { status: "failed" },
      });

      await db.eventLog.create({
        data: {
          shop,
          eventType: "billing_failed",
          payload: JSON.stringify({
            saleId: sale.id,
            orderId,
            error:
              billingError instanceof Error
                ? billingError.message
                : "Error desconocido",
          }),
          idempotencyKey: `billing-fail-${shop}-${orderId}`,
        },
      });
    }

    return jsonResponse({
      status: "success",
      saleId: sale.id,
      billingStatus,
    }, 200, cors);
  } catch (error) {
    console.error("[Conversion] Error inesperado:", error);
    return jsonResponse(
      { error: "Error interno del servidor" },
      500,
      cors,
    );
  }
};

function jsonResponse(data: Record<string, unknown>, status = 200, extraHeaders: Record<string, string> = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...extraHeaders },
  });
}
