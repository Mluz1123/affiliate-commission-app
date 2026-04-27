/**
 * Utilidad para activar/gestionar el Web Pixel de la app.
 *
 * Usa la mutación `webPixelCreate` para registrar el pixel
 * en la tienda del comerciante cuando la app se instala.
 */

import type { AdminApiContext } from "@shopify/shopify-app-react-router/server";

/**
 * Asegura que el Web Pixel de afiliados esté activo en la tienda.
 * Si ya existe, no hace nada. Si no existe, lo crea.
 */
export async function ensurePixelActive(admin: AdminApiContext): Promise<{
  success: boolean;
  pixelId?: string;
  error?: string;
}> {
  try {
    // 1. Buscar si ya existe un pixel
    console.log("[Pixel] Buscando pixel existente en Shopify...");
    const listResponse = await admin.graphql(
      `#graphql
      query {
        webPixel { id }
      }`
    );
    
    if (!listResponse.ok) {
      const errorText = await listResponse.text();
      console.error("[Pixel] Error en la consulta de lista:", errorText);
      return { success: false, error: "Error al consultar pixeles" };
    }

    const listData = (await listResponse.json()) as {
      data?: { webPixel?: { id: string } };
    };
    const existingPixel = listData.data?.webPixel;

    const variables = {
      webPixel: {
        settings: JSON.stringify({
          appUrl: (process.env.SHOPIFY_APP_URL || "").replace(/\/$/, ""),
        }),
      },
    };

    let result;

    if (existingPixel) {
      console.log("[Pixel] Encontrado pixel ID:", existingPixel.id, ". Actualizando...");
      const updateResponse = await admin.graphql(
        `#graphql
        mutation webPixelUpdate($id: ID!, $webPixel: WebPixelInput!) {
          webPixelUpdate(id: $id, webPixel: $webPixel) {
            webPixel { id }
            userErrors { code message }
          }
        }`,
        { variables: { id: existingPixel.id, ...variables } }
      );
      const updateData = (await updateResponse.json()) as {
        data?: { webPixelUpdate?: { webPixel?: { id: string }, userErrors: Array<{ message: string }> } };
      };
      result = updateData.data?.webPixelUpdate;
    } else {
      console.log("[Pixel] No se encontró pixel. Creando uno nuevo...");
      const createResponse = await admin.graphql(
        `#graphql
        mutation webPixelCreate($webPixel: WebPixelInput!) {
          webPixelCreate(webPixel: $webPixel) {
            webPixel { id }
            userErrors { code message }
          }
        }`,
        { variables }
      );
      const createData = (await createResponse.json()) as {
        data?: { webPixelCreate?: { webPixel?: { id: string }, userErrors: Array<{ message: string }> } };
      };
      result = createData.data?.webPixelCreate;
    }

    if (!result) {
      console.error("[Pixel] No se recibió respuesta de Shopify");
      return { success: false, error: "Error en la comunicación con Shopify" };
    }

    if (result.userErrors && result.userErrors.length > 0) {
      console.error("[Pixel] Errores de Shopify:", result.userErrors);
      return {
        success: false,
        error: result.userErrors.map((e: { message: string }) => e.message).join(", "),
      };
    }

    console.log("[Pixel] ¡ÉXITO! Web Pixel configurado correctamente:", result.webPixel?.id);
    return {
      success: true,
      pixelId: result.webPixel?.id,
    };
  } catch (error: unknown) {
    console.error("[Pixel] Error crítico al gestionar Web Pixel:");

    const err = error as { graphQLErrors?: unknown; message?: string };
    if (err.graphQLErrors) {
      console.error("[Pixel] Detalles de GraphQL:", JSON.stringify(err.graphQLErrors, null, 2));
    } else {
      console.error("[Pixel]", error);
    }

    return {
      success: false,
      error: err.message || "Error desconocido",
    };
  }
}
