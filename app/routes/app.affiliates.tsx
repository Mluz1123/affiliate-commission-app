import { useEffect, useState } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Outlet, useFetcher, useLoaderData, useMatch, useNavigate } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  FormLayout,
  IndexTable,
  InlineStack,
  Modal,
  Page,
  Text,
  TextField,
} from "@shopify/polaris";
import { authenticate } from "../shopify.server";
import { boundary } from "@shopify/shopify-app-react-router/server";
import db from "../db.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;

  const affiliates = await db.affiliate.findMany({
    where: { shop },
    orderBy: { createdAt: "desc" },
    include: { _count: { select: { referralSales: true } } },
  });

  return {
    affiliates: affiliates.map((a) => ({
      id: a.id,
      code: a.code,
      name: a.name,
      email: a.email,
      commissionRate: a.commissionRate,
      isActive: a.isActive,
      salesCount: a._count.referralSales,
      createdAt: a.createdAt.toISOString(),
    })),
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const formData = await request.formData();
  const intent = formData.get("intent") as string;

  if (intent === "create") {
    const code = (formData.get("code") as string || "").trim().toUpperCase();
    const name = (formData.get("name") as string || "").trim();
    const email = (formData.get("email") as string || "").trim() || null;
    const commissionRate = parseFloat(formData.get("commissionRate") as string) || 5.0;

    if (!code || !name) return { error: "Código y nombre son obligatorios." };
    if (!/^[A-Z0-9_-]{2,50}$/.test(code)) {
      return { error: "El código solo puede contener letras, números, guiones y guiones bajos (2-50 caracteres)." };
    }
    if (commissionRate < 0 || commissionRate > 100) {
      return { error: "La comisión debe estar entre 0% y 100%." };
    }

    const existing = await db.affiliate.findUnique({ where: { shop_code: { shop, code } } });
    if (existing) return { error: `Ya existe un afiliado con el código "${code}".` };

    await db.affiliate.create({ data: { shop, code, name, email, commissionRate } });
    return { success: true, message: `Afiliado "${name}" creado exitosamente.` };
  }

  if (intent === "delete") {
    const id = formData.get("id") as string;
    if (!id) return { error: "ID del afiliado requerido." };
    await db.affiliate.delete({ where: { id } });
    return { success: true, message: "Afiliado eliminado." };
  }

  if (intent === "toggle") {
    const id = formData.get("id") as string;
    const isActive = formData.get("isActive") === "true";
    await db.affiliate.update({ where: { id }, data: { isActive: !isActive } });
    return { success: true, message: `Afiliado ${!isActive ? "activado" : "desactivado"}.` };
  }

  return { error: "Acción no válida." };
};

export default function AffiliatesPage() {
  const isDetailRoute = useMatch("/app/affiliates/:id");
  const { affiliates } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const shopify = useAppBridge();
  const navigate = useNavigate();

  const [showModal, setShowModal] = useState(false);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [commissionRate, setCommissionRate] = useState("5");

  const isSubmitting = fetcher.state !== "idle";

  useEffect(() => {
    if (fetcher.data && "success" in fetcher.data && fetcher.data.success) {
      shopify.toast.show(fetcher.data.message || "Operación exitosa");
      setShowModal(false);
      resetForm();
    }
    if (fetcher.data && "error" in fetcher.data && fetcher.data.error) {
      shopify.toast.show(fetcher.data.error, { isError: true });
    }
  }, [fetcher.data, shopify]);

  const resetForm = () => { setCode(""); setName(""); setEmail(""); setCommissionRate("5"); };

  const submit = (data: Record<string, string>) => {
    const formData = new FormData();
    Object.entries(data).forEach(([k, v]) => formData.set(k, v));
    fetcher.submit(formData, { method: "POST" });
  };

  if (isDetailRoute) return <Outlet />;

  return (
    <Page
      title="Gestión de Afiliados"
      primaryAction={{ content: "Agregar Afiliado", onAction: () => setShowModal(true) }}
    >
      <Card>
        {affiliates.length === 0 ? (
          <EmptyState
            heading="No hay afiliados registrados"
            action={{ content: "Crear primer afiliado", onAction: () => setShowModal(true) }}
            image=""
          >
            <p>Crea tu primer afiliado para comenzar a rastrear ventas referidas.</p>
          </EmptyState>
        ) : (
          <IndexTable
            resourceName={{ singular: "afiliado", plural: "afiliados" }}
            itemCount={affiliates.length}
            headings={[
              { title: "Código" },
              { title: "Nombre" },
              { title: "Email" },
              { title: "Comisión %" },
              { title: "Ventas" },
              { title: "Estado" },
              { title: "Acciones" },
            ]}
            selectable={false}
          >
            {affiliates.map((affiliate, index) => (
              <IndexTable.Row key={affiliate.id} id={affiliate.id} position={index}>
                <IndexTable.Cell>
                  <Text as="span" fontWeight="bold">{affiliate.code}</Text>
                </IndexTable.Cell>
                <IndexTable.Cell>
                  <Button variant="plain" onClick={() => navigate(`/app/affiliates/${affiliate.id}`)}>
                    {affiliate.name}
                  </Button>
                </IndexTable.Cell>
                <IndexTable.Cell>
                  <Text as="span" tone="subdued">{affiliate.email || "—"}</Text>
                </IndexTable.Cell>
                <IndexTable.Cell>{affiliate.commissionRate}%</IndexTable.Cell>
                <IndexTable.Cell>
                  <Badge>{String(affiliate.salesCount)}</Badge>
                </IndexTable.Cell>
                <IndexTable.Cell>
                  <Badge tone={affiliate.isActive ? "success" : "critical"}>
                    {affiliate.isActive ? "Activo" : "Inactivo"}
                  </Badge>
                </IndexTable.Cell>
                <IndexTable.Cell>
                  <InlineStack gap="200">
                    <Button
                      variant="plain"
                      disabled={isSubmitting}
                      onClick={() => submit({ intent: "toggle", id: affiliate.id, isActive: String(affiliate.isActive) })}
                    >
                      {affiliate.isActive ? "Desactivar" : "Activar"}
                    </Button>
                    <Button
                      variant="plain"
                      tone="critical"
                      disabled={isSubmitting}
                      onClick={() => submit({ intent: "delete", id: affiliate.id })}
                    >
                      Eliminar
                    </Button>
                  </InlineStack>
                </IndexTable.Cell>
              </IndexTable.Row>
            ))}
          </IndexTable>
        )}
      </Card>

      <Modal
        open={showModal}
        onClose={() => { setShowModal(false); resetForm(); }}
        title="Nuevo Afiliado"
        primaryAction={{
          content: "Crear Afiliado",
          onAction: () => submit({ intent: "create", code, name, email, commissionRate }),
          loading: isSubmitting,
        }}
        secondaryActions={[{ content: "Cancelar", onAction: () => { setShowModal(false); resetForm(); } }]}
      >
        <Modal.Section>
          <FormLayout>
            <TextField
              label="Código del Afiliado *"
              value={code}
              onChange={setCode}
              autoComplete="off"
              helpText="Solo letras, números, guiones y guiones bajos (2-50 caracteres)"
            />
            <TextField
              label="Nombre *"
              value={name}
              onChange={setName}
              autoComplete="off"
            />
            <TextField
              label="Email (opcional)"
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
          </FormLayout>
        </Modal.Section>
      </Modal>
    </Page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
