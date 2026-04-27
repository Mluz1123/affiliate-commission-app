/**
 * Web Pixel Extension — Affiliate Tracking Pixel
 *
 * Se suscribe al evento checkout_completed de Shopify.
 * Cuando un cliente completa una compra:
 * 1. Lee la cookie `affiliate_ref` persistida por el Theme App Extension
 * 2. Extrae datos de la orden (total, orderId, moneda)
 * 3. Envía un POST al backend vía App Proxy (seguro, firmado por Shopify)
 *
 * IMPORTANTE: Este código corre en un sandbox aislado (iframe).
 * No tiene acceso al DOM ni a variables globales del storefront.
 * Usa `browser.cookie` del Web Pixels API para leer cookies.
 */

import { register } from "@shopify/web-pixels-extension";

register(({ analytics, browser, init, settings }) => {
  // Suscribirse al evento de checkout completado
  analytics.subscribe("checkout_completed", async (event) => {
    console.log("[Affiliate Pixel] Evento checkout_completed detectado", event);
    try {
      // 1. Leer la cookie del afiliado (persistida por el Theme App Extension)
      const affiliateRef = await browser.cookie.get("affiliate_ref");
      console.log("[Affiliate Pixel] Cookie leída:", affiliateRef);

      // Si no hay cookie de afiliado, no es una venta referida — salir
      if (!affiliateRef) {
        console.log("[Affiliate Pixel] Saliendo porque no hay cookie.");
        return;
      }

      // 2. Extraer datos de la orden del evento
      const checkout = event.data.checkout;

      if (!checkout) {
        console.error("[Affiliate Pixel] No checkout data in event");
        return;
      }

      const totalPriceRaw = checkout.totalPrice?.amount;
      const orderId = checkout.order?.id;
      const currency = checkout.currencyCode || "USD";
      const checkoutToken = checkout.token;

      // Validar que tenemos los datos necesarios
      const totalPrice = Number(totalPriceRaw);
      if (!totalPriceRaw || isNaN(totalPrice) || !orderId) {
        console.error("[Affiliate Pixel] Missing totalPrice or orderId");
        return;
      }

      // 3. Construir payload de conversión
      const payload = {
        affiliateCode: decodeURIComponent(affiliateRef),
        orderId: orderId,
        orderTotal: totalPrice,
        currency: currency,
        checkoutToken: checkoutToken || null,
        timestamp: event.timestamp,
        clientId: event.clientId,
        shop: init.data.shop.myshopifyDomain,
      };

      // 4. Enviar al backend via URL directa (no App Proxy — mismo origen bloqueado por Shopify)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const appUrl = (settings as any)?.appUrl as string | undefined;
      if (!appUrl) {
        console.error("[Affiliate Pixel] appUrl no disponible en settings. Abre la página de Configuración de la app para sincronizar el pixel.");
        return;
      }
      const proxyUrl = `${appUrl}/api/conversion`;

      console.log("[Affiliate Pixel] Enviando a:", proxyUrl);

      await fetch(proxyUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
        // keepalive asegura que el request se complete incluso si la página se cierra
        keepalive: true,
      });
    } catch (error) {
      // Los errores del pixel se capturan silenciosamente.
      // No impactan la experiencia del usuario.
      console.error("[Affiliate Pixel] Error:", error);
    }
  });
});
