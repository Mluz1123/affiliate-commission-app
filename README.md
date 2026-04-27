# Affiliate & Commission Engine — Shopify App

Motor de afiliados y comisiones para Shopify. Permite a los comerciantes crear campañas de afiliados, rastrear ventas referidas y monetizar la plataforma mediante una tarifa de servicio del 5% por cada venta referida, cobrada automáticamente vía la Billing API de Shopify.

---

## Tabla de Contenidos

1. [Instalación y Ejecución Local](#1-instalación-y-ejecución-local)
2. [Cómo Funciona el Sistema](#2-cómo-funciona-el-sistema)
3. [Decisiones de Arquitectura](#3-decisiones-de-arquitectura)
4. [Base de Datos: Justificación y Escalabilidad](#4-base-de-datos-justificación-y-escalabilidad)
5. [DevOps: Entornos, CI/CD y Despliegue](#5-devops-entornos-cicd-y-despliegue)
6. [Seguridad](#6-seguridad)
7. [Verificación Post-Setup](#7-verificación-post-setup)

---

## 1. Instalación y Ejecución Local

### Prerrequisitos

- Node.js >= 20
- [Shopify CLI](https://shopify.dev/docs/apps/tools/cli) instalado globalmente (`npm install -g @shopify/cli`)
- Cuenta de Partners de Shopify con una Development Store

### Pasos

```bash
# 1. Clonar el repositorio
git clone <url-del-repositorio>
cd affiliate-commission-app

# 2. Configurar variables de entorno
cp .env.example .env
# Editar .env con tus credenciales de Shopify (SHOPIFY_API_KEY, SHOPIFY_API_SECRET)

# 3. Instalar dependencias
npm install

# 4. Generar el cliente Prisma y aplicar migraciones
npm run setup

# 5. Iniciar en modo desarrollo (crea un túnel Cloudflare automáticamente)
npm run dev
```

El CLI abrirá un menú interactivo. Selecciona tu app del Partner Dashboard y tu tienda de desarrollo. Presiona `P` para abrir el panel admin embebido en Shopify.

### Activar el sistema completo

Después de instalar la app en la tienda:

1. En el panel de la app, ir a **Configuración** → activar el **Plan de Uso** (define el monto máximo mensual, por defecto $100 USD). Shopify redirige al merchant para confirmar el cargo.
2. En el admin de Shopify: **Tienda Online → Temas → Personalizar → App Embeds** → activar **"Affiliate Tracker"**.
3. Crear un afiliado en la sección **Afiliados** con un código como `TIENDASMART2026`.
4. Probar el flujo visitando: `https://tu-tienda.myshopify.com?ref=TIENDASMART2026`

### Comandos disponibles

```bash
npm run dev          # Desarrollo con Shopify CLI + túnel Cloudflare
npm run build        # Build de producción
npm start            # Servir el build de producción
npm run setup        # Generar Prisma client + aplicar migraciones
npm run lint         # ESLint con caché
npm run typecheck    # TypeScript + generación de tipos de React Router
npm run deploy       # Desplegar extensiones a Shopify vía CLI
npx prisma studio    # GUI de la base de datos
npx prisma migrate dev --name <nombre>  # Nueva migración
```

---

## 2. Cómo Funciona el Sistema

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                          FLUJO DE CONVERSIÓN                                │
│                                                                             │
│  1. CAPTURA                                                                 │
│  Cliente visita tienda.com?ref=TIENDASMART2026                              │
│         │                                                                   │
│         ▼                                                                   │
│  Theme App Extension (affiliate-tracker.js)                                 │
│  · Detecta ?ref= en la URL                                                  │
│  · Sanitiza: /^[A-Za-z0-9_-]{2,50}$/                                       │
│  · Persiste cookie affiliate_ref (30 días, SameSite=Lax, Secure)           │
│                                                                             │
│  2. CONVERSIÓN                                                              │
│  Cliente completa checkout → evento checkout_completed                      │
│         │                                                                   │
│         ▼                                                                   │
│  Web Pixel Extension (sandbox aislado)                                      │
│  · Lee cookie vía browser.cookie.get("affiliate_ref")                      │
│  · Extrae orderId, orderTotal, currency del evento                          │
│  · POST keepalive a ${appUrl}/api/conversion                                │
│                                                                             │
│  3. PROCESAMIENTO (Backend)                                                 │
│  /api/conversion                                                            │
│  · Autenticación vía App Proxy (HMAC de Shopify)                           │
│  · Validación y sanitización del payload                                    │
│  · Idempotencia: @@unique([shop, orderId])                                  │
│  · Busca afiliado activo en la BD                                           │
│  · Calcula: appServiceFee = total × 5%                                      │
│             affiliateCommission = total × commissionRate%                   │
│  · Persiste ReferralSale                                                    │
│  · Crea appUsageRecord en Shopify Billing API (con retry + backoff)        │
│  · Registra en EventLog (auditoría)                                         │
│         │                                                                   │
│         ▼                                                                   │
│  SQLite (dev) / PostgreSQL (prod)                                           │
│  Affiliate · ReferralSale · BillingSubscription · EventLog                 │
└─────────────────────────────────────────────────────────────────────────────┘
```

### Stack Tecnológico

| Categoría | Tecnología | Versión |
|-----------|-----------|---------|
| Framework | React Router | v7 |
| Lenguaje | TypeScript | 5.9 |
| Frontend | React + Polaris + App Bridge | 18 / 13 / 4 |
| ORM | Prisma | 6 |
| BD (dev) | SQLite | — |
| BD (prod) | PostgreSQL | 16+ recomendado |
| Shopify API | GraphQL Admin API | October 2025 |
| Extensiones | Web Pixel + Theme App Extension | — |

---

## 3. Decisiones de Arquitectura

### 3.1 ¿Por qué React Router v7 y no Next.js o Remix?

La prueba lo exige, y también es la elección correcta para este contexto. Shopify mantiene `@shopify/shopify-app-react-router`, su adaptador oficial de servidor para React Router v7 (sucesor directo de Remix). Esto implica:

- **Autenticación lista**: `authenticate.admin()`, `authenticate.public.appProxy()`, `authenticate.webhook()` están integrados sin configuración adicional.
- **Session storage**: `PrismaSessionStorage` del paquete oficial elimina la necesidad de un Redis separado para las sesiones OAuth.
- **SSR nativo**: El modelo loader/action de React Router es un ajuste perfecto para las rutas embebidas en Shopify (no se necesita Apollo Client ni un BFF adicional).

**Alternativa descartada — Next.js con App Router:** el SDK de Shopify no tiene soporte oficial para Server Components. Habría requerido un adaptador de terceros y gestión manual del session storage. Más complejidad, menos garantías.

### 3.2 ¿Por qué Web Pixel y no ScriptTags?

| Criterio | Web Pixel (elegido) | ScriptTags (legacy) |
|----------|-------------------|-------------------|
| Aislamiento | Sandbox iframe — no accede al DOM | Acceso completo al DOM |
| Rendimiento | No bloquea el Critical Rendering Path | Puede retrasar el LCP |
| API de eventos | Tipada y declarativa (`checkout_completed`) | Polling manual o eventos custom |
| Futuro | Estándar oficial de Shopify (2024+) | En proceso de deprecación |
| Checkout | Funciona dentro del checkout de Shopify | Bloqueado en checkouts modernos |

Los ScriptTags fueron descartados en el mismo análisis: no funcionan en el nuevo checkout de Shopify (One-Page Checkout), lo que hace imposible capturar `checkout_completed` de forma confiable.

### 3.3 Manejo de asincronía e idempotencia en el flujo de billing

El mayor riesgo en un sistema de billing es cobrar dos veces la misma venta. La solución implementa **tres capas de protección**:

**Capa 1 — Constraint único en BD:**
```sql
UNIQUE (shop, orderId)  -- ReferralSale
```
Si el pixel envía el evento dos veces (red inestable, retry del browser), la segunda inserción falla con un error de constraint y el endpoint retorna `{ status: "already_processed" }` sin crear ningún cargo.

**Capa 2 — `idempotencyKey` en la Billing API:**
```
idempotencyKey: "usage-{shop}-{orderId}"
```
Shopify garantiza que si dos requests llegan con el mismo `idempotencyKey`, solo se crea un `AppUsageRecord`. Esto protege incluso si el backend procesa la misma orden dos veces antes de que la BD registre la primera.

**Capa 3 — Backoff exponencial con jitter:**
```
Intento 1: inmediato
Intento 2: 1000ms + jitter(0-500ms)
Intento 3: 2000ms + jitter(0-500ms)
Intento 4: 4000ms + jitter(0-500ms)   ← máximo 3 reintentos
```
El jitter aleatorio previene el "thundering herd": si 500 tiendas tienen un pico simultáneo y todas fallan en el mismo instante, los reintentos sin jitter crean otro pico idéntico 1 segundo después. Con jitter, los reintentos se distribuyen en el tiempo.

**Consistencia Pixel → Billing:**

La arquitectura garantiza atomicidad a nivel de aplicación: el `ReferralSale` se crea primero con `status: "pending"`. Si el `appUsageRecord` de Shopify falla después de los reintentos, el registro queda en `status: "failed"` y el `EventLog` guarda el error con todos los detalles. Esto permite un proceso de reprocesamiento manual o automático sin riesgo de duplicados (la clave de idempotencia sigue siendo la misma).

**¿Por qué no una cola de mensajes (SQS/Pub-Sub) en el MVP?**

Para el MVP con una instancia, el backoff síncrono dentro del request es suficiente y más simple. Sin embargo, bloquea el worker de Node.js durante los reintentos. En producción con carga alta, esto se resolvería con una cola asíncrona (ver sección 3.4).

### 3.4 Adaptación para alta concurrencia (1,000+ tiendas, Black Friday)

El salto de MVP a producción real requiere cambios en tres áreas:

**Base de datos:**
- SQLite → PostgreSQL con PgBouncer (connection pooling). SQLite no soporta escrituras concurrentes de múltiples instancias.
- Índices compuestos ya están definidos en el esquema. Ver sección 4 para particionamiento.

**Procesamiento de billing asíncrono:**
En lugar de crear el `appUsageRecord` de forma síncrona dentro del request del pixel, se encola el evento:

```
Pixel POST → /api/conversion
  → Valida payload + escribe ReferralSale (status: "pending")
  → Encola job { saleId, subscriptionLineItemId, amount, idempotencyKey }
  → Retorna 202 Accepted inmediatamente

Worker separado (BullMQ / SQS consumer):
  → Lee la cola
  → Llama appUsageRecordCreate con backoff
  → Actualiza ReferralSale.status a "billed" o "failed"
```

Esto desacopla la latencia de la Billing API de Shopify (que puede estar throttleada) de la respuesta al pixel. El pixel recibe respuesta inmediata y el cargo se procesa en background. Con Shopify's leaky bucket (rate limit de ~50 req/s para la Billing API), una cola permite absorber picos sin perder ningún registro.

**Instancias múltiples:**
Con múltiples instancias del servidor, la idempotencia a nivel de BD (`UNIQUE [shop, orderId]`) sigue protegiendo contra duplicados incluso con race conditions. PostgreSQL garantiza que solo una transacción ganará el constraint; la otra recibirá un error que el código convierte en `already_processed`.

---

## 4. Base de Datos: Justificación y Escalabilidad

### 4.1 Esquema actual (SQLite + Prisma)

```
Session            ← Sesiones OAuth de Shopify (1 por tienda)
Affiliate          ← Afiliados registrados por el merchant
  ├── code         ← Único por tienda (ej: "TIENDASMART2026")
  └── commissionRate  ← Porcentaje (ej: 5.0 = 5%)

ReferralSale       ← Una por conversión (idempotente)
  ├── @@unique([shop, orderId])   ← Previene duplicados
  ├── affiliateCommission         ← total × commissionRate%
  ├── appServiceFee               ← total × 5%
  ├── usageRecordId               ← ID del AppUsageRecord en Shopify
  └── status                      ← pending | billed | failed

BillingSubscription  ← Una por tienda (tracking de la suscripción activa)
  └── subscriptionLineItemId   ← Necesario para crear UsageRecords

EventLog           ← Append-only (auditoría completa de eventos)
  └── idempotencyKey           ← Para deduplicación de logs
```

### 4.2 Estrategia de índices

Las queries más frecuentes en producción son:

```sql
-- Dashboard: métricas por tienda
SELECT SUM(orderTotal), SUM(appServiceFee) FROM ReferralSale WHERE shop = ?
→ Cubierto por: INDEX (shop)

-- Dashboard: ventas recientes
SELECT * FROM ReferralSale WHERE shop = ? ORDER BY createdAt DESC LIMIT 10
→ Cubierto por: INDEX (shop) + el ORDER BY usa el PK (createdAt en el futuro)

-- Detalle de afiliado: ventas por afiliado
SELECT * FROM ReferralSale WHERE shop = ? AND affiliateId = ?
→ Cubierto por: INDEX (shop, affiliateId)

-- Idempotencia: check si la orden ya existe
SELECT id FROM ReferralSale WHERE shop = ? AND orderId = ?
→ Cubierto por: UNIQUE (shop, orderId)

-- Reprocesamiento: ventas fallidas
SELECT * FROM ReferralSale WHERE status = 'failed'
→ Cubierto por: INDEX (status)
```

### 4.3 SQLite → PostgreSQL: justificación y plan de migración

**SQLite es apropiado para el MVP porque:**
- Cero infraestructura adicional (un archivo en disco)
- Latencia sub-milisegundo (sin red)
- WAL mode permite lecturas concurrentes sin bloqueos
- Prisma abstrae el dialecto; cambiar de provider es un comando

**Cuándo migrar a PostgreSQL:**
- Más de 1 instancia del servidor (Docker Swarm, Kubernetes, auto-scaling)
- Más de ~1,000 escrituras por hora sostenidas
- Se necesita replicación para alta disponibilidad

**Pasos concretos de migración:**

```bash
# 1. Cambiar en schema.prisma
datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

# 2. Generar y revisar la migración
npx prisma migrate diff --from-empty --to-schema-datamodel prisma/schema.prisma --script

# 3. Aplicar en producción (con zero-downtime mediante shadow database)
npx prisma migrate deploy
```

### 4.4 Estrategia para millones de registros de eventos

Con 1,000 tiendas procesando 100 ventas/día cada una, `ReferralSale` crece a ~3M registros/año y `EventLog` a ~30M/año.

**Particionamiento por tiempo en PostgreSQL:**

```sql
-- ReferralSale particionada por mes (PostgreSQL 10+)
CREATE TABLE "ReferralSale" (
  ...
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now()
) PARTITION BY RANGE ("createdAt");

CREATE TABLE "ReferralSale_2026_01" PARTITION OF "ReferralSale"
  FOR VALUES FROM ('2026-01-01') TO ('2026-02-01');
```

Esto permite hacer `DROP PARTITION` de particiones antiguas en lugar de `DELETE` (sin bloqueos de tabla) y mantiene los índices pequeños por partición.

**EventLog como tabla de solo escritura:**

El `EventLog` no necesita índices de lectura frecuente en producción. La recomendación es:
1. Mantener solo 90 días en PostgreSQL
2. Archivar el histórico a S3/BigQuery para análisis offline
3. Usar `TimescaleDB` si se necesita análisis en tiempo real de alta frecuencia

**Consistencia de datos bajo carga:**

PostgreSQL con `READ COMMITTED` (el nivel por defecto) garantiza que el check de idempotencia (`SELECT ... WHERE shop = ? AND orderId = ?`) y la inserción posterior sean consistentes gracias al constraint `UNIQUE`. Si dos requests concurrentes intentan insertar la misma orden:
- La primera gana el lock
- La segunda recibe `UniqueConstraintViolation` y retorna `already_processed`

No se necesita un nivel de aislamiento más estricto ni locks explícitos para este patrón.

---

## 5. DevOps: Entornos, CI/CD y Despliegue

### 5.1 Gestión del ciclo de vida de entornos

```
┌─────────────────┐    ┌─────────────────┐    ┌─────────────────┐
│   DESARROLLO    │    │    STAGING      │    │   PRODUCCIÓN    │
│                 │───▶│                 │───▶│                 │
│ shopify app dev │    │ Docker + Fly.io │    │ Docker + Fly.io │
│ SQLite local    │    │ PostgreSQL      │    │ PostgreSQL      │
│ billing test:✓  │    │ billing test:✓  │    │ billing test:✗  │
│ .env local      │    │ .env.staging    │    │ Fly Secrets     │
│ Tunnel auto     │    │ Dominio fijo    │    │ Dominio propio  │
└─────────────────┘    └─────────────────┘    └─────────────────┘
```

**En el Partner Dashboard de Shopify** se crean **3 apps separadas**:
- `affiliate-engine-dev` → conectada a cada developer con su tunnel local
- `affiliate-engine-staging` → conectada a la URL de staging, tiendas de prueba
- `affiliate-engine-production` → la app pública del Partner Dashboard

Esto es crítico: una sola app no puede apuntar a múltiples URLs simultáneamente. Separar las apps evita que un deploy a staging rompa las sesiones de producción.

### 5.2 Pipeline CI/CD (GitHub Actions)

El workflow completo está en `.github/workflows/deploy.yml`. El flujo es:

```
Push a rama feature → PR → Review
  └── CI en PR:
      ├── npm ci
      ├── prisma generate
      ├── eslint
      ├── tsc --noEmit
      ├── npm run build
      └── npm audit --audit-level=high

Merge a main → Deploy automático:
  ├── Los mismos checks de calidad
  ├── flyctl deploy --remote-only   ← Build en la nube de Fly.io
  ├── shopify app deploy --force    ← Extensiones al Partner Dashboard
  └── Health check: GET /health → { "status": "ok" }
```

**¿Por qué no deploy desde PR?** El `appUsageRecordCreate` tiene efecto real en dinero de los merchants. Cualquier bug en staging que llegue a producción por un merge accidental puede generar cargos incorrectos. El gate en `main` asegura revisión humana.

### 5.3 Configuración del servidor en producción (Fly.io)

```bash
# Crear la app en Fly.io
flyctl launch --no-deploy

# Configurar secretos (nunca en .env de producción)
flyctl secrets set \
  SHOPIFY_API_KEY="..." \
  SHOPIFY_API_SECRET="..." \
  SHOPIFY_APP_URL="https://mi-app.fly.dev" \
  DATABASE_URL="postgresql://user:pass@host:5432/db" \
  APP_SERVICE_FEE_RATE="0.05" \
  BILLING_CAPPED_AMOUNT="100.00" \
  NODE_ENV="production"

# Asignar un volumen persistente para la BD (solo si se usa SQLite en producción)
# Para PostgreSQL, usar Fly Postgres o una BD externa (Supabase, Neon, AWS RDS)
flyctl postgres create

# Desplegar
flyctl deploy --remote-only
```

**`fly.toml` relevante:**
```toml
[http_service]
  internal_port = 3000
  force_https = true

  [[http_service.checks]]
  interval = "30s"
  timeout = "5s"
  grace_period = "10s"
  method = "GET"
  path = "/health"    # ← Endpoint implementado en api.health.tsx
```

### 5.4 Rotación de secretos

| Secreto | Estrategia de rotación |
|---------|----------------------|
| `SHOPIFY_API_SECRET` | Rotar en Partner Dashboard → `flyctl secrets set` → redeploy (sin downtime en Fly.io: las instancias existentes siguen corriendo hasta que las nuevas están healthy) |
| `DATABASE_URL` | Cambiar password en PostgreSQL → actualizar en Fly Secrets → redeploy |
| `SHOPIFY_API_KEY` | Cambiar requiere actualizar el `client_id` en `shopify.app.toml` y redeploy |
| `FLY_API_TOKEN` | Rotar en Fly.io Dashboard → actualizar en GitHub Secrets |

**Estrategia recomendada:** usar `flyctl secrets set` (encriptado en reposo por Fly.io). Para compliance más estricto, integrar con AWS Secrets Manager o HashiCorp Vault mediante un sidecar que inyecta los secretos al arranque.

### 5.5 Monitoreo y health checks

**Endpoint de salud:** `GET /health`

```json
{
  "status": "ok",
  "timestamp": "2026-04-26T15:30:00.000Z",
  "uptime": 3600,
  "latencyMs": 2,
  "checks": {
    "database": {
      "status": "ok",
      "latencyMs": 1
    }
  }
}
```

Retorna `200` si todo está healthy, `503` si la BD no responde.

**Alertas recomendadas para producción:**

```
ratio(status="failed" / total) > 5%  → Alert: billing failures
database.latencyMs > 500ms           → Alert: DB degraded
/health retorna 503 por >30s         → Alert: app down (PagerDuty)
ReferralSale con status="pending" >1h → Alert: billing queue stuck
```

**Logs estructurados (JSON):** todos los logs del sistema tienen el prefijo `[Billing]`, `[Conversion API]`, `[Affiliate Pixel]`. En producción, configurar el runtime para enviar stdout a Datadog, Grafana Loki, o AWS CloudWatch con el formato JSON para facilitar las queries.

---

## 6. Seguridad

### Validación y sanitización

| Input | Validación |
|-------|-----------|
| Código de afiliado | `/^[A-Z0-9_-]{2,50}$/` — solo alfanumérico |
| Total de orden | `parseFloat(toFixed(2))` — máximo 2 decimales, > 0 |
| Email | Solo se guarda si es string no vacío; no se valida formato más allá de la UI |
| Payload completo | Verificado tipo por tipo antes de cualquier operación de BD |

### Autenticación por capa

| Superficie | Método | Garantía |
|-----------|--------|---------|
| Admin Panel (`/app/*`) | `authenticate.admin(request)` | Session token firmado por Shopify |
| Conversiones (`/api/conversion`) | `authenticate.public.appProxy(request)` | Firma HMAC del App Proxy |
| Webhooks (`/webhooks/*`) | `authenticate.webhook(request)` | HMAC del webhook de Shopify |
| Health (`/health`) | Sin auth | Solo información de disponibilidad, sin datos sensibles |

### Protecciones adicionales

- **CORS en `/api/conversion`**: Solo acepta requests de orígenes `*.myshopify.com` y `*.shopify.com`. En desarrollo acepta cualquier origen para permitir el tunnel.
- **Cookie del storefront**: `SameSite=Lax; Secure; path=/` — no se envía en requests cross-site iniciados por terceros.
- **Web Pixel sandbox**: El código del pixel corre en un iframe aislado sin acceso al DOM ni a variables globales del storefront.
- **No hay endpoints públicos sin autenticación** excepto `/health` (que no expone datos sensibles).

---

## 7. Verificación Post-Setup

```bash
# 1. Verificar que la BD está ok
curl https://tu-app.fly.dev/health
# → { "status": "ok", "checks": { "database": { "status": "ok" } } }

# 2. Verificar TypeScript
npm run typecheck

# 3. Verificar ESLint
npm run lint

# 4. Build completo
npm run build

# 5. Inspeccionar la BD
npx prisma studio
```

### Flujo de prueba manual completo

1. `npm run dev` → instalar la app en la tienda de desarrollo
2. **Configuración** → activar el Plan de Uso (billing)
3. **Afiliados** → crear afiliado con código `TIENDASMART2026`, comisión 10%
4. En el admin de Shopify: **Temas → Personalizar → App Embeds** → activar "Affiliate Tracker"
5. Visitar la tienda: `https://tu-tienda.myshopify.com?ref=TIENDASMART2026`
6. DevTools → Application → Cookies → verificar que `affiliate_ref=TIENDASMART2026` existe
7. Completar un checkout de prueba (producto de $100)
8. **Dashboard** → verificar: 1 venta, $5 comisión app, $10 comisión afiliado
9. Shopify Admin → **Settings → Billing** → verificar el `AppUsageRecord` de $5

---

## Licencia

Proyecto privado — Prueba técnica Converxity.
