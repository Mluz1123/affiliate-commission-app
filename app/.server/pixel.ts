import type { AdminApiContext } from "@shopify/shopify-app-react-router/server";

export async function ensurePixelActive(admin: AdminApiContext): Promise<{
  success: boolean;
  pixelId?: string;
  error?: string;
}> {
  try {
    console.log("[Pixel] Buscando pixel existente en Shopify...");

    let existingPixel: { id: string } | null = null;
    try {
      const listResponse = await admin.graphql(`#graphql
        query { webPixel { id } }
      `);
      const listData = (await listResponse.json()) as {
        data?: { webPixel?: { id: string } | null };
        errors?: Array<{ message: string }>;
      };
      existingPixel = listData.data?.webPixel ?? null;
    } catch (queryErr: unknown) {
      const msg = (queryErr as { message?: string }).message ?? "";
      if (msg.toLowerCase().includes("no web pixel")) {
        console.log("[Pixel] Query lanzó 'no web pixel' — asumiendo que no existe instancia todavía.");
        existingPixel = null;
      } else {
        throw queryErr; // error real, re-lanzar
      }
    }

    console.log("[Pixel] Pixel existente:", existingPixel?.id ?? "ninguno");

    const pixelInput = {
      settings: JSON.stringify({
        appUrl: (process.env.SHOPIFY_APP_URL || "").replace(/\/$/, ""),
      }),
    };

    // Si existe un pixel, intentar eliminarlo para recrearlo limpio
    if (existingPixel) {
      console.log("[Pixel] Eliminando pixel existente ID:", existingPixel.id);
      const deleteResponse = await admin.graphql(
        `#graphql
        mutation webPixelDelete($id: ID!) {
          webPixelDelete(id: $id) {
            deletedWebPixelId
            userErrors { code message }
          }
        }`,
        { variables: { id: existingPixel.id } }
      );
      const deleteData = (await deleteResponse.json()) as {
        data?: { webPixelDelete?: { deletedWebPixelId?: string; userErrors: Array<{ code: string; message: string }> } };
      };
      const deleteResult = deleteData.data?.webPixelDelete;
      if (deleteResult?.userErrors?.length) {
        console.warn("[Pixel] Errores al eliminar pixel:", deleteResult.userErrors);
        // No es fatal — intentar crear igual
      } else {
        console.log("[Pixel] Pixel eliminado:", deleteResult?.deletedWebPixelId);
      }
    }

    // Crear pixel nuevo con la URL actual
    console.log("[Pixel] Creando pixel con appUrl:", pixelInput.settings);
    const createResponse = await admin.graphql(
      `#graphql
      mutation webPixelCreate($webPixel: WebPixelInput!) {
        webPixelCreate(webPixel: $webPixel) {
          webPixel { id }
          userErrors { code message }
        }
      }`,
      { variables: { webPixel: pixelInput } }
    );
    const createData = (await createResponse.json()) as {
      data?: { webPixelCreate?: { webPixel?: { id: string }; userErrors: Array<{ code: string; message: string }> } };
      errors?: Array<{ message: string }>;
    };

    if (createData.errors?.length) {
      console.error("[Pixel] GraphQL errors en create:", createData.errors);
      return { success: false, error: createData.errors.map((e) => e.message).join(", ") };
    }

    const result = createData.data?.webPixelCreate;

    if (!result) {
      return { success: false, error: "No se recibió respuesta de Shopify" };
    }

    if (result.userErrors?.length) {
      console.error("[Pixel] userErrors en create:", result.userErrors);
      return { success: false, error: result.userErrors.map((e) => e.message).join(", ") };
    }

    console.log("[Pixel] ¡ÉXITO! Web Pixel creado:", result.webPixel?.id);
    return { success: true, pixelId: result.webPixel?.id };
  } catch (error: unknown) {
    const err = error as { message?: string; errors?: unknown };
    console.error("[Pixel] Error crítico:", err.message ?? error);
    if (err.errors) {
      console.error("[Pixel] Detalles:", JSON.stringify(err.errors, null, 2));
    }
    return { success: false, error: err.message || "Error desconocido" };
  }
}
