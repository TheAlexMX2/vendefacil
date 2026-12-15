# Plan de Implementación del Backend — VendeFácil (`vendefacil.online`)

**Fecha:** 2026-12-15  
**Producto:** VendeFácil — Creador de tiendas en línea para emprendedores y microcomercios en México  
**Frontend de referencia:** React 18 + Vite + Tailwind CSS + Zustand (`src/stores/useBuilderStore.js`, `src/stores/useUIStore.js`)

---

## 1. Resumen Ejecutivo y Restricciones de Negocio

VendeFácil convierte un constructor WYSIWYG sin registro en la landing page en tiendas reales publicadas bajo `*.vendefacil.online` (o dominio propio `.com`/`.mx`), manteniendo una economía unitaria viable con una única tarifa mensual baja.

### Verdades del Producto que Gobiernan el Diseño Técnico
1. **Plan único (`Plan Lite`):** `$99 MXN/mes`, cancelable en 1 clic sin plazos forzosos ni penalizaciones.
2. **0% comisiones de plataforma:** VendeFácil nunca retiene porcentaje sobre las ventas del comercio. El cobro al comprador final ocurre directamente contra la cuenta de Mercado Pago del comercio (`marketplace_fee: 0`).
3. **Capacidad por tienda:** hasta **10 productos activos** por tienda.
4. **Subdominio inmediato + dominio propio:** provisión instantánea de `https://[slug].vendefacil.online` con certificado SSL/TLS 256-bit, más opción de conectar un dominio personalizado desde el panel.
5. **Medios de pago mexicanos:** Mercado Pago (tarjetas de crédito/débito, efectivo en OXXO y transferencia SPEI) con manejo explícito de pagos inmediatos y pagos asíncronos pendientes (`pending`).
6. **Imágenes optimizadas:** almacenamiento en nube con conversión automática a **WebP**, límite de 5 MB en origen y entrega vía CDN sin costos variables de ancho de banda que erosionen el margen de `$99 MXN`.
7. **Alertas por WhatsApp:** envío automático de resumen de pedido al WhatsApp del comercio cuando un pago queda acreditado (`approved`).
8. **Cumplimiento legal en México:** apego a la **LFPDPPP** (Ley Federal de Protección de Datos Personales en Posesión de los Particulares), aviso de privacidad y mecanismos para ejercer derechos ARCO.

---

## 2. Arquitectura y Stack Recomendado

La arquitectura prioriza **bajo costo fijo por tienda**, **baja latencia en México/LATAM** y **simplicidad operativa** (un monolito modular TypeScript + worker de colas antes de dividir en microservicios innecesarios).

| Capa | Tecnología recomendada | Justificación técnica y económica |
|---|---|---|
| **API Principal** | **Node.js 22 + TypeScript + Fastify + Zod** | Alto rendimiento, tipado estricto compartido con validadores de entrada/salida y baja huella de memoria. |
| **ORM y Migraciones** | **Drizzle ORM** | SQL transparente y ligero, cero sobrecarga de runtime, migraciones versionadas en SQL. |
| **Base de Datos** | **PostgreSQL 16** (Neon / Supabase / Railway) | Multi-tenant lógico por `store_id`, integridad referencial en órdenes/suscripciones e índices únicos para `slug` y `custom_domain`. |
| **Almacenamiento e Imágenes** | **Cloudflare R2 + Sharp (WebP)** | `$0 USD` de egress (tráfico saliente ilimitado hacia el CDN), ideal para mantener rentable el plan de `$99 MXN`. |
| **Multi-tenant y SSL** | **Cloudflare DNS (`*.vendefacil.online`) + Cloudflare for SaaS** | Emisión y renovación automática de certificados TLS para subdominios y dominios `.com`/`.mx` de comercios sin administrar Nginx/Certbot manual. |
| **Colas y Tareas Asíncronas** | **Redis (Upstash) + BullMQ** | Procesamiento idempotente de webhooks de Mercado Pago, reintentos de WhatsApp, procesamiento WebP y verificación DNS. |
| **Correo Transaccional** | **Resend** | Entrega rápida en México de Magic Links, recuperación de contraseña y recibos de pedido. |
| **Pagos y Suscripciones** | **Mercado Pago API (Preapproval + OAuth + Checkout Pro)** | Suscripciones recurrentes de `$99 MXN/mes` para VendeFácil y cobro directo del comprador hacia la cuenta del comercio. |
| **Mensajería WhatsApp** | **WhatsApp Cloud API (Meta oficial)** | Plantillas transaccionales verificadas de bajo costo por conversación de utilidad sin intermediarios costosos por asiento. |
| **Observabilidad** | **Pino (JSON logs) + Sentry + OpenTelemetry** | Trazabilidad por `requestId`, `storeId` y `paymentId` para auditar cobros sin exponer secretos. |

### Diagrama de Arquitectura

```mermaid
flowchart TB
  Merchant["Comerciante (Landing / Panel Admin)"] -->|"HTTPS / REST JSON"| CF["Cloudflare Edge (CDN + SSL + Custom Hostnames)"]
  Buyer["Comprador Móvil (*.vendefacil.online o .com)"] -->|"HTTPS Storefront"| CF

  CF -->|"Assets estáticos WebP"| R2["Cloudflare R2 (Logos y Productos)"]
  CF -->|"API & SSR/Storefront"| API["Fastify API (Node.js 22 + TypeScript)"]

  API -->|"Drizzle ORM"| PG[("PostgreSQL 16")]
  API -->|"Encola jobs"| Redis[("Redis + BullMQ")]
  API -->|"Presigned PUT / WebP"| R2

  Worker["Worker BullMQ"] --> PG
  Worker --> R2
  Worker -->|"Plantilla de pedido"| WA["WhatsApp Cloud API (Meta)"]
  Worker -->|"Magic Link / Recibos"| Mail["Resend (SMTP / API)"]
  Worker -->|"Verificación DNS / SSL"| CFAPI["Cloudflare for SaaS API"]

  MP["Mercado Pago (Suscripciones + Checkout + OAuth)"] -->|"Webhooks HMAC"| API
  API -->|"Consulta estado real de pago"| MP
```

### Pipeline de Imágenes (WebP + Seguridad)
1. El frontend solicita una URL firmada (`POST /api/v1/uploads/presign`) declarando `purpose` (`logo` | `product`), `contentType` (`image/jpeg`, `image/png`, `image/webp`) y `sizeBytes` (`<= 5 MB`).
2. El archivo sube directamente a un bucket de cuarentena/temporal en R2 (`raw/...`) para no saturar la memoria del servidor API.
3. Un job de BullMQ (o procesamiento síncrono ligero en stream) valida los **magic bytes** reales del archivo, elimina metadatos **EXIF/GPS** por privacidad, convierte y genera dos variantes WebP:
   - `product` (`1200x1200` max `fit: inside`, calidad `82` + miniatura `400x400` para tarjetas del catálogo).
   - `logo` (`512x512` max `fit: inside`, fondo transparente preservado en WebP lossless/near-lossless).
4. Se guardan las URLs definitivas en CDN y se elimina el archivo temporal `raw/`.

---

## 3. Modelo de Datos Relacional (PostgreSQL)

Todos los precios se almacenan en **centavos enteros (`INTEGER`)** para evitar errores de punto flotante (`$280 MXN` = `28000`). Las credenciales OAuth de Mercado Pago se cifran en reposo con **AES-256-GCM** usando una clave maestra rotatoria en variables de entorno/KMS.

### Esquema SQL (DDL Base)

```sql
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Usuarios / Comerciantes
CREATE TABLE users (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name         TEXT NOT NULL,
  email             TEXT NOT NULL UNIQUE,
  password_hash     TEXT, -- Nullable cuando el alta inicial fue vía Magic Link
  whatsapp_phone    TEXT, -- Formato E.164 ej. +525512345678
  email_verified_at TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at        TIMESTAMPTZ -- Soft delete para solicitudes ARCO / auditoría fiscal
);

-- Sesiones con refresh/session tokens hasheados (SHA-256)
CREATE TABLE sessions (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash        TEXT NOT NULL UNIQUE,
  user_agent        TEXT,
  ip_address        INET,
  expires_at        TIMESTAMPTZ NOT NULL,
  revoked_at        TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Tokens de un solo uso para Magic Link y recuperación de contraseña
CREATE TABLE auth_tokens (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose           TEXT NOT NULL CHECK (purpose IN ('magic_link', 'password_reset')),
  token_hash        TEXT NOT NULL UNIQUE,
  expires_at        TIMESTAMPTZ NOT NULL,
  consumed_at       TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Tiendas (1 tienda por comercio en Plan Lite inicialmente)
CREATE TABLE stores (
  id                        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id                  UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  brand_name                TEXT NOT NULL CHECK (char_length(brand_name) BETWEEN 2 AND 40),
  slug                      TEXT NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]{3,40}$'),
  category_title            TEXT NOT NULL DEFAULT 'Catálogo destacado',
  theme_id                  TEXT NOT NULL DEFAULT 'pine', -- pine | ink | emerald | sand | slate | espresso
  theme_hex                 TEXT NOT NULL DEFAULT '#156563',
  logo_url                  TEXT,
  whatsapp_alerts_enabled   BOOLEAN NOT NULL DEFAULT false,
  custom_domain             TEXT UNIQUE, -- ej. tienda.midominio.com
  custom_domain_status      TEXT NOT NULL DEFAULT 'none'
                              CHECK (custom_domain_status IN ('none', 'pending_dns', 'issuing_ssl', 'active', 'error')),
  cf_custom_hostname_id     TEXT,
  status                    TEXT NOT NULL DEFAULT 'draft'
                              CHECK (status IN ('draft', 'active', 'paused', 'suspended')),
  published_at              TIMESTAMPTZ,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Productos (máximo 10 activos por tienda en Plan Lite)
CREATE TABLE products (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id          UUID NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  name              TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  description       TEXT,
  price_mxn_cents   INTEGER NOT NULL CHECK (price_mxn_cents >= 100 AND price_mxn_cents <= 99999900),
  image_url         TEXT NOT NULL,
  thumbnail_url     TEXT NOT NULL,
  sort_order        INTEGER NOT NULL DEFAULT 0,
  is_active         BOOLEAN NOT NULL DEFAULT true,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_products_store_active ON products(store_id, is_active, sort_order);

-- Suscripciones Plan Lite ($99 MXN/mes)
CREATE TABLE subscriptions (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id              UUID NOT NULL UNIQUE REFERENCES stores(id) ON DELETE RESTRICT,
  plan_code             TEXT NOT NULL DEFAULT 'lite_99_mxn',
  amount_mxn_cents      INTEGER NOT NULL DEFAULT 9900,
  mp_preapproval_id     TEXT UNIQUE,
  status                TEXT NOT NULL DEFAULT 'incomplete'
                          CHECK (status IN ('incomplete', 'authorized', 'paused', 'cancelled', 'past_due')),
  current_period_start  TIMESTAMPTZ,
  current_period_end    TIMESTAMPTZ,
  cancel_at_period_end  BOOLEAN NOT NULL DEFAULT false,
  cancelled_at          TIMESTAMPTZ,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Conexión OAuth de Mercado Pago del comercio (cobro directo, 0% comisión)
CREATE TABLE mercadopago_connections (
  id                        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id                  UUID NOT NULL UNIQUE REFERENCES stores(id) ON DELETE CASCADE,
  mp_user_id                TEXT NOT NULL,
  access_token_encrypted    TEXT NOT NULL,
  refresh_token_encrypted   TEXT NOT NULL,
  token_expires_at          TIMESTAMPTZ NOT NULL,
  live_mode                 BOOLEAN NOT NULL DEFAULT true,
  connected_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Pedidos de compradores en el storefront público
CREATE TABLE orders (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id              UUID NOT NULL REFERENCES stores(id) ON DELETE RESTRICT,
  order_number          TEXT NOT NULL, -- ej. VF-000142
  buyer_name            TEXT NOT NULL,
  buyer_email           TEXT NOT NULL,
  buyer_phone           TEXT,
  total_mxn_cents       INTEGER NOT NULL CHECK (total_mxn_cents > 0),
  payment_status        TEXT NOT NULL DEFAULT 'pending'
                          CHECK (payment_status IN ('pending', 'in_process', 'approved', 'rejected', 'cancelled', 'refunded')),
  fulfillment_status    TEXT NOT NULL DEFAULT 'new'
                          CHECK (fulfillment_status IN ('new', 'preparing', 'shipped', 'delivered', 'cancelled')),
  mp_preference_id      TEXT UNIQUE,
  mp_payment_id         TEXT UNIQUE,
  payment_method_type   TEXT, -- credit_card | debit_card | ticket (OXXO) | bank_transfer (SPEI)
  paid_at               TIMESTAMPTZ,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (store_id, order_number)
);

CREATE TABLE order_items (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id              UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id            UUID REFERENCES products(id) ON DELETE SET NULL,
  product_name_snapshot TEXT NOT NULL,
  unit_price_mxn_cents  INTEGER NOT NULL,
  quantity              INTEGER NOT NULL CHECK (quantity >= 1 AND quantity <= 99)
);

-- Auditoría de notificaciones (WhatsApp y Email)
CREATE TABLE notification_logs (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id            UUID NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  order_id            UUID REFERENCES orders(id) ON DELETE SET NULL,
  channel             TEXT NOT NULL CHECK (channel IN ('whatsapp', 'email')),
  recipient           TEXT NOT NULL,
  template_name       TEXT NOT NULL,
  provider_message_id TEXT,
  status              TEXT NOT NULL CHECK (status IN ('queued', 'sent', 'delivered', 'failed')),
  error_detail        TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Registro idempotente de webhooks externos
CREATE TABLE webhook_events (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider            TEXT NOT NULL CHECK (provider IN ('mercadopago', 'whatsapp', 'cloudflare')),
  external_event_id   TEXT NOT NULL,
  topic               TEXT NOT NULL,
  payload             JSONB NOT NULL,
  processed_at        TIMESTAMPTZ,
  status              TEXT NOT NULL DEFAULT 'received'
                        CHECK (status IN ('received', 'processed', 'ignored', 'failed')),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (provider, external_event_id)
);
```

### Reglas de Integridad Adicionales
- **Límite de 10 productos activos:** al crear o reactivar un producto, ejecutar la verificación dentro de una transacción con bloqueo de fila sobre la tienda (`SELECT id FROM stores WHERE id = $1 FOR UPDATE`) para evitar condiciones de carrera que superen los 10 productos activos.
- **Slugs reservados:** tabla o constante de aplicación bloqueando `www`, `api`, `app`, `admin`, `panel`, `cdn`, `assets`, `billing`, `auth`, `soporte`, `status`, `vendefacil`, `demo`, `mail`, `checkout`, `static`.
- **Unificación del slug:** replicar exactamente `slugifyBrand` del frontend (`src/utils/formatters.js`: minúsculas, sin acentos, solo `[a-z0-9]`, longitud mínima 3 y máxima 40; si hay colisión al publicar, sugerir alternativas como `${slug}mx`, `${slug}2`).

---

## 4. Contratos de API REST (`/api/v1`)

### 4.1 Constructor Público (sin autenticación previa)

| Método y Ruta | Propósito | Request / Response clave |
|---|---|---|
| `GET /api/v1/subdomains/check?slug=cafedonpedro` | Verifica disponibilidad real del subdominio en tiempo real | `200 { available: true, normalizedSlug: "cafedonpedro", suggestions: [] }` |
| `POST /api/v1/uploads/presign` | Genera URL firmada temporal en R2 para logo o foto de producto | Req: `{ purpose, contentType, sizeBytes }` -> `200 { uploadUrl, tempKey, expiresIn }` |
| `POST /api/v1/onboarding/publish` | Crea usuario + tienda en `draft` + producto inicial + orden de suscripción Plan Lite en MP | Req: `{ fullName, email, authMode: "password" \| "magic_link", password?, brandName, slug, themeId, logoTempKey?, product: { name, priceMxn, imageTempKey \| presetId } }` -> `201 { storeUrl, checkoutUrl, storeId }` |

### 4.2 Autenticación y Sesiones (Cookie `HttpOnly` + `SameSite=Lax`)

| Método y Ruta | Propósito | Notas de comportamiento |
|---|---|---|
| `POST /api/v1/auth/login` | Acceso con correo y contraseña | Verifica Argon2id, emite cookie de sesión; responde `200 { user, store }` o `401` genérico. |
| `POST /api/v1/auth/magic-link` | Envía enlace de un clic al correo (TTL 15 min) | Siempre responde `200` neutro para no filtrar correos registrados. |
| `POST /api/v1/auth/magic-link/verify` | Consume token de un clic y abre sesión | Marca `consumed_at`, setea cookie de sesión y devuelve destino del panel. |
| `POST /api/v1/auth/password-reset` | Inicia recuperación de contraseña | Genera token de 30 min, envía correo vía Resend y responde `200` neutro. |
| `POST /api/v1/auth/password-reset/confirm` | Aplica nueva contraseña | Valida mínimo 8 caracteres, actualiza hash y revoca sesiones anteriores. |
| `POST /api/v1/auth/logout` | Cierra sesión actual | Revoca `sessions.revoked_at` y limpia cookie. |
| `GET /api/v1/auth/me` | Hidrata usuario, tienda y estado de suscripción | Usado por el futuro panel administrativo. |

### 4.3 Panel del Comerciante (requiere sesión + pertenencia `store.owner_id`)

| Método y Ruta | Propósito |
|---|---|
| `GET / PATCH /api/v1/dashboard/store` | Leer o actualizar nombre de marca, `categoryTitle`, `themeId`, logo y teléfono WhatsApp de alertas. |
| `GET / POST / PATCH / DELETE /api/v1/dashboard/products` | CRUD completo de catálogo con bloqueo transaccional en **máximo 10 productos activos**. |
| `GET / PATCH /api/v1/dashboard/orders` | Listar pedidos paginados por tienda y actualizar `fulfillment_status` (`new` -> `preparing` -> `shipped` -> `delivered`). |
| `GET /api/v1/dashboard/mercadopago/connect` | Genera URL OAuth de Mercado Pago con `state` firmado (CSRF) para vincular la cuenta del comercio. |
| `GET /api/v1/dashboard/mercadopago/callback` | Intercambia `code` por `access_token` / `refresh_token`, los cifra con AES-256-GCM y guarda `mp_user_id`. |
| `DELETE /api/v1/dashboard/mercadopago` | Desvincula cuenta de Mercado Pago (pausa checkout público hasta reconexión). |
| `POST / GET / DELETE /api/v1/dashboard/domain` | Registra dominio propio (`.com`/`.mx`), crea Custom Hostname en Cloudflare for SaaS y devuelve registros DNS (`CNAME` + TXT de validación) con estado en vivo. |
| `GET /api/v1/dashboard/billing/subscription` | Consulta estado del Plan Lite (`$99 MXN/mes`), próxima fecha de cobro y método de pago. |
| `POST /api/v1/dashboard/billing/cancel` | Cancelación en 1 clic sin fricción (`cancel_at_period_end = true` o cancelación inmediata en MP Preapproval). |

### 4.4 Storefront Público (resuelto por encabezado `Host`)

| Método y Ruta | Propósito |
|---|---|
| `GET /api/v1/public/storefront` | Resuelve la tienda por `Host` (`slug.vendefacil.online` o `custom_domain`), valida `status = 'active'` y devuelve marca, tema, logo y productos activos (nunca expone secretos ni datos privados del dueño). |
| `POST /api/v1/public/checkout` | Recibe `{ items: [{ productId, quantity }], buyer: { name, email, phone } }`, recalcula precios reales desde PostgreSQL en centavos, crea `order` en `pending` y genera preferencia de **Checkout Pro** usando el `access_token` del comercio con **`marketplace_fee: 0`**, devolviendo `initPoint`. |

### 4.5 Webhooks Externos

| Método y Ruta | Propósito |
|---|---|
| `POST /api/v1/webhooks/mercadopago/subscriptions` | Recibe eventos de suscripción (`subscription_preapproval`, `subscription_authorized_payment`), verifica firma HMAC `x-signature`, consulta la API de MP y activa/pausa/suspende `stores.status`. |
| `POST /api/v1/webhooks/mercadopago/payments` | Recibe notificaciones de cobro de tiendas (`payment`), verifica HMAC, consulta `GET /v1/payments/{id}` con el token del comercio correspondiente, marca `orders.payment_status = 'approved'` y encola aviso por WhatsApp + email. |
| `POST /api/v1/webhooks/whatsapp` | Actualiza estado de entrega (`sent` / `delivered` / `failed`) en `notification_logs`. |

---

## 5. Flujos Críticos e Integraciones

### 5.1 Onboarding y Suscripción Plan Lite (`$99 MXN/mes`)

```mermaid
sequenceDiagram
  actor M as Comerciante
  participant UI as Landing Builder (React)
  participant API as Fastify API
  participant R2 as Cloudflare R2
  participant MP as Mercado Pago (VendeFácil)

  M->>UI: Configura marca, color, foto y precio
  M->>UI: Llena PublishModal y pulsa "Pagar $99 MXN"
  opt Subió logo o foto local
    UI->>API: POST /uploads/presign
    API-->>UI: uploadUrl + tempKey
    UI->>R2: PUT imagen directa
  end
  UI->>API: POST /onboarding/publish
  API->>API: Crea user + store(draft) + product(1) + subscription(incomplete)
  API->>MP: Crea Preapproval ($99 MXN/mes, external_reference=store_id)
  MP-->>API: init_point
  API-->>UI: { checkoutUrl, storeUrl }
  UI->>M: Redirige a Mercado Pago / muestra espera
  MP->>API: Webhook subscription_preapproval (authorized)
  API->>MP: GET /preapproval/{id} (verificación fuente de verdad)
  API->>API: Actualiza subscription=authorized y store.status=active
  API-->>M: Correo de bienvenida + enlace al panel y tienda activa
```

### 5.2 Cobro Directo del Comprador (`0%` Comisión) + Manejo de OXXO/SPEI

```mermaid
sequenceDiagram
  actor C as Comprador
  participant SF as Storefront (*.vendefacil.online)
  participant API as Fastify API
  participant MP as Mercado Pago (Cuenta del Comercio)
  participant Q as BullMQ + WhatsApp

  C->>SF: Selecciona cantidad y pulsa "Comprar con Mercado Pago"
  SF->>API: POST /public/checkout
  API->>API: Lee precios reales de BD (ignora monto del cliente)
  API->>API: Crea order(pending) y descifra access_token del comercio
  API->>MP: POST /checkout/preferences (marketplace_fee=0, notification_url)
  MP-->>API: init_point
  API-->>SF: { initPoint }
  SF->>C: Redirige a Checkout Pro del comercio
  Note over C,MP: Tarjeta aprueba al instante; OXXO/SPEI queda en pending hasta que el cliente pague
  MP->>API: Webhook payment (action=payment.updated)
  API->>API: Verifica firma x-signature e idempotencia en webhook_events
  API->>MP: GET /v1/payments/{id}
  alt status == approved
    API->>API: Marca order.payment_status = approved, paid_at = now()
    API->>Q: Encola notifyOrderApproved(orderId)
    Q->>C: Email de confirmación de compra
    Q->>M: WhatsApp Cloud API (plantilla de nuevo pedido pagado)
  else status == pending / in_process (OXXO/SPEI)
    API->>API: Mantiene order en pending sin disparar alerta de venta cerrada
  end
```

### 5.3 Notificación Automática por WhatsApp (con Fallback a Correo)
- **Proveedor:** WhatsApp Cloud API oficial de Meta usando plantilla preaprobada categoría `UTILITY`:
  - Variables: `{{1}}` nombre de tienda, `{{2}}` número de pedido (`VF-000142`), `{{3}}` resumen producto x cantidad, `{{4}}` total en MXN, `{{5}}` método de pago (`Tarjeta` / `OXXO` / `SPEI`).
- **Resiliencia:** BullMQ aplica hasta 5 reintentos con *exponential backoff*. Si el comercio aún no vinculó su número o Meta falla tras los reintentos, el worker dispara automáticamente un correo prioritario vía Resend con el detalle completo del pedido y registra la falla en `notification_logs`.
- **Renovación OAuth de Mercado Pago:** un job programado diario revisa `mercadopago_connections` con `token_expires_at < now() + interval '7 days'` y renueva el `refresh_token` antes de que caduque el checkout de la tienda.

---

## 6. Seguridad, Privacidad (LFPDPPP) y Observabilidad

1. **Autenticación y Contraseñas:**
   - Hashing con **Argon2id** (`memoryCost: 65536`, `timeCost: 3`, `parallelism: 1`).
   - Sesiones en cookies `HttpOnly`, `Secure`, `SameSite=Lax`, con validación de encabezado `Origin` en mutaciones.
   - Tokens de Magic Link y recuperación almacenados solo como hash SHA-256 con expiración corta (15–30 min) y consumo único.
2. **Protección contra Abuso y Fraude:**
   - Rate limiting por IP y por usuario/tienda (`@fastify/rate-limit` respaldado por Redis): ej. máx. 10 intentos/min en `/auth/login`, máx. 20 presigns/hora por IP.
   - Nunca confiar en precios enviados por el navegador en `/public/checkout`; el servidor siempre consulta `products.price_mxn_cents`.
   - Verificación obligatoria de firma `x-signature` en webhooks de Mercado Pago **más** consulta `GET` directa a la API de Mercado Pago antes de cambiar el estado de una suscripción o pedido.
3. **Privacidad y LFPDPPP (México):**
   - Eliminación de metadatos EXIF (ubicación GPS, dispositivo) en toda imagen subida.
   - Endpoints internos/panel para **Derechos ARCO**: exportación JSON de datos de la tienda/pedidos del comerciante y anonimización/borrado de cuenta respetando los plazos mínimos de retención fiscal de registros de facturación.
4. **Observabilidad y Respaldos:**
   - Logs JSON estructurados (Pino) redactando automáticamente `password`, `authorization`, `cookie`, `access_token` y `refresh_token`.
   - Backups diarios automatizados de PostgreSQL con retención mínima de 30 días y pruebas mensuales de restauración.

---

## 7. Mapeo Exacto de Integración Frontend → Backend

La transición desde la landing actual debe preservar intacta la experiencia **cero fricción sin registro** en `#creador` (mientras el visitante edita en el navegador sigue siendo 100% local e instantáneo) y conectar las acciones de persistencia/publicación:

| Archivo y símbolo actual en el frontend | Comportamiento simulado actual | Integración real con el Backend |
|---|---|---|
| `src/components/StoreBuilderCard.jsx` (`Disponible` fijo en línea 123) | Muestra `"Disponible"` sin consultar red para cualquier `brandSlug`. | Agregar *debounce* de `350ms` al cambiar `brandName` para llamar `GET /api/v1/subdomains/check?slug=...`. Mostrar `"Disponible"`, `"En uso · prueba [sugerencia]"` o `"Nombre reservado"`. |
| `src/stores/useBuilderStore.js` (`uploadLogoFile`, `uploadProductFile`) | Lee la imagen localmente con `FileReader` (`dataURL`) en el navegador. | Mantener `FileReader` (o `URL.createObjectURL`) para vista previa inmediata `<16ms` en `PhoneMockup`, y en paralelo subir a `POST /api/v1/uploads/presign` -> R2 guardando `logoTempKey` / `productImageTempKey` en el store. |
| `src/stores/useBuilderStore.js` (`simulateBuy`) | Incrementa `cartCount` y muestra `"Pedido de prueba listo"` por 2 segundos. | **Conservar como simulador** en la landing page (`/`), ya que ahí el visitante está probando su tienda demo. En el storefront publicado (`*.vendefacil.online`), este botón llamará a `POST /api/v1/public/checkout` y redirigirá a `initPoint` de Mercado Pago. |
| `src/stores/useUIStore.js` (`submitPublishCheckout`) | `setTimeout` de `900ms` que pasa `PublishModal` a `isSuccess = true`. | Reemplazar por llamada a `POST /api/v1/onboarding/publish` enviando el estado de `useBuilderStore` + `publishForm`. Redirigir al `checkoutUrl` de Mercado Pago (o abrir flujo de pago) y mostrar estado de confirmación cuando regrese con `?publish=success` verificado por API. |
| `src/stores/useUIStore.js` (`submitLogin`) | `setTimeout` de `700ms` que muestra `"Acceso verificado"` y cierra el modal. | Llamar a `POST /api/v1/auth/login`; en éxito, redirigir al panel `/panel` (o subdominio de administración); en `401`, mostrar error en línea dentro de `LoginModal`. |
| `src/stores/useUIStore.js` (`requestPasswordReset`) | Marca `resetSent: true` localmente en memoria. | Llamar a `POST /api/v1/auth/password-reset` con `{ email }` cuando el correo tenga formato válido y mostrar el mensaje neutro de confirmación. |
| `src/utils/formatters.js` (`slugifyBrand`) | Limpia acentos y caracteres no alfanuméricos dejando `[a-z0-9]`. | Extraer a paquete/contrato compartido (o replicar idéntico) añadiendo longitud máxima `40` y validación de mínimo `3` caracteres antes de consultar disponibilidad. |

---

## 8. Roadmap por Fases

### Fase 0: Fundación e Infraestructura Base (Semana 1)
- **Entregables:** Monorepo o repositorio backend separado (`apps/api`, `apps/worker`), configuración Fastify + TypeScript + Zod + Pino, PostgreSQL 16 + Drizzle ORM con migración inicial, Redis + BullMQ, bucket Cloudflare R2 y variables de entorno validadas al arranque.
- **Criterio de aceptación:** Healthcheck `/healthz` verificando DB + Redis, suite base de pruebas de integración con PostgreSQL levantada en CI.

### Fase 1: Autenticación, Subida WebP y Disponibilidad de Subdominios (Semanas 2–3)
- **Entregables:** Endpoints `/auth/login`, `/auth/magic-link`, `/auth/password-reset`, `/auth/logout`, `/auth/me`; `/subdomains/check` con lista de slugs reservados; `/uploads/presign` + worker de conversión WebP con `sharp` y limpieza EXIF.
- **Criterio de aceptación:** Inicio de sesión con cookie `HttpOnly`, Magic Link funcional con Resend, subida de JPG/PNG de 4 MB convertida a WebP `< 250 KB` sin metadatos EXIF.

### Fase 2: Onboarding y Suscripción Plan Lite `$99 MXN/mes` (Semanas 4–5)
- **Entregables:** `POST /onboarding/publish`, integración con Mercado Pago Preapproval (`$99 MXN/mes`), receptor de webhooks con validación HMAC `x-signature` e idempotencia en `webhook_events`, activación automática de `stores.status = 'active'` y cancelación en 1 clic.
- **Criterio de aceptación:** Simulación end-to-end en Sandbox de Mercado Pago activando tienda y revocando acceso al cancelar/fallar cobro, con doble entrega de webhook ignorada idempotentemente.

### Fase 3: Storefront Multi-tenant, Catálogo (máx. 10) y Checkout Directo `0%` (Semanas 6–8)
- **Entregables:** Resolución de storefront por `Host` (`GET /public/storefront`), CRUD de productos con bloqueo transaccional en 10 activos, flujo OAuth de Mercado Pago del comercio con cifrado AES-256-GCM, `POST /public/checkout` con `marketplace_fee: 0` y webhook de pagos aprobados/pendientes.
- **Criterio de aceptación:** Dos comercios operando en subdominios distintos (`tienda1.vendefacil.online` y `tienda2.vendefacil.online`), compra real en sandbox acreditada directo al vendedor sin retención de comisión y manejo correcto de orden OXXO pendiente -> aprobada.

### Fase 4: Alertas WhatsApp, Dominios Personalizados y Panel Admin (Semanas 9–10)
- **Entregables:** Worker de notificaciones WhatsApp Cloud API + fallback por correo, integración con Cloudflare for SaaS para dominios `.com`/`.mx` con verificación DNS/SSL, vistas reales del panel del comerciante (pedidos, catálogo, tema, dominio, facturación) y endpoints ARCO.
- **Criterio de aceptación:** Pedido aprobado entrega plantilla WhatsApp en `< 10s`; dominio de prueba conectado emite certificado SSL válido automáticamente.

### Fase 5: Endurecimiento, Migración del Frontend y Lanzamiento (Semanas 11–12)
- **Entregables:** Integración completa de `useBuilderStore.js` y `useUIStore.js` con `/api/v1`, pruebas de carga en storefront público, auditoría de seguridad (OWASP ASVS nivel 1/2), alertas Sentry/uptime y respaldo automatizado probado.
- **Criterio de aceptación:** Pruebas E2E con Playwright cubriendo constructor -> publicación -> login -> checkout -> webhook sin errores ni fugas de datos entre tenants.

---

## 9. Estimación de Costos e Infraestructura (Economía Unitaria a `$99 MXN/mes`)

Supuestos de referencia (tipo de cambio referencial `1 USD ≈ $20 MXN`; comisiones de procesamiento de Mercado Pago por el cobro de la suscripción mensual de `$99 MXN` estimadas en `~3.5% + $4 MXN + IVA ≈ $9 MXN` por tienda activa).

| Escala | Ingreso Bruto (`$99 MXN` / tienda) | Comisión cobro MP suscripción (~`$9 MXN`/tienda) | Infraestructura mensual estimada (API + Postgres + Redis + R2 + Resend + Cloudflare) | Costo WhatsApp Cloud API (estimado ~20 pedidos/tienda utilidad) | Margen Bruto Estimado |
|---|---|---|---|---|---|
| **10 tiendas** (Beta inicial) | `$990 MXN` (~`$50 USD`) | `~$90 MXN` | `~$400–$600 MXN` (`$20–$30 USD`, planes iniciales administrados + R2 free tier) | `~$40–$80 MXN` | `~$220–$460 MXN` (~22%–46%) — punto de equilibrio operativo alrededor de **7–8 tiendas** |
| **100 tiendas** | `$9,900 MXN` (~`$495 USD`) | `~$900 MXN` | `~$1,000–$1,400 MXN` (`$50–$70 USD`, API escalada + Postgres dedicado pequeño + Cloudflare for SaaS base) | `~$400–$700 MXN` | `~$6,900–$7,600 MXN` (~70%–77%) |
| **1,000 tiendas** | `$99,000 MXN` (~`$4,950 USD`) | `~$9,000 MXN` | `~$3,600–$5,500 MXN` (`$180–$275 USD`, Postgres escalado + workers + R2 storage + 1,000 Custom Hostnames) | `~$4,000–$7,000 MXN` | `~$77,500–$82,400 MXN` (~78%–83%) |

**Claves para sostener el margen a `$99 MXN/mes`:**
- **Cloudflare R2** evita cargos crecientes por ancho de banda cuando los catálogos reciben picos de tráfico desde TikTok o Instagram.
- El límite estricto de **10 productos activos** con conversión obligatoria a **WebP** acota el almacenamiento por tienda a `< 5 MB` reales (~5 GB totales para 1,000 tiendas).
- Al cobrar directamente hacia la cuenta Mercado Pago del comercio (`marketplace_fee: 0`), VendeFácil no asume costos de dispersión ni riesgo financiero de contracargos sobre las ventas del comercio.
