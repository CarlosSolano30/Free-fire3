# Documentación de Integración — API de Recargazo (v1)

Descubrimiento ejecutado en Fase 1 contra `https://recargazo.com/api/v1`.

## 1. Autenticación

- **Método válido**: `Authorization: Bearer <RECARGAZO_API_KEY>` (`200 OK`)
- **Método rechazado**: `X-API-Key: <RECARGAZO_API_KEY>` devuelve `401`:
  ```json
  {
    "error": {
      "code": "unauthorized",
      "message": "Falta la clave de API o no es válida. Envíala en la cabecera Authorization: Bearer <tu clave>."
    }
  }
  ```
- La llave se almacena exclusivamente en `process.env.RECARGAZO_API_KEY` y solo se consume desde `lib/recargazo.ts`.

---

## 2. Endpoints Verificados

### 2.1 Consulta de Saldo — `GET /balance`

- **Request**: `GET https://recargazo.com/api/v1/balance`
- **Response `200`**:
  ```json
  {
    "data": {
      "balance": "0.00",
      "currency": "USDT"
    }
  }
  ```

### 2.2 Catálogo de Productos — `GET /products` y `GET /products/{id}`

- **Request**: `GET https://recargazo.com/api/v1/products/997dfcae-e36b-41c8-b57f-1449120e278c` (Free Fire LATAM)
- **Response `200` (fragmento real)**:
  ```json
  {
    "data": {
      "id": "997dfcae-e36b-41c8-b57f-1449120e278c",
      "slug": "free-fire-latam-recarga",
      "name": "Free Fire (LATAM)",
      "type": "topup",
      "region": "LATAM",
      "from_price": "0.42",
      "currency": "USDT",
      "fields": [{ "key": "player_id", "label": "ID de jugador", "type": "text" }],
      "validates_player": true,
      "offers": [
        { "id": "528241c6-90ab-426d-a197-2f7b4d60b39f", "name": "110 Diamantes", "price": "0.75", "in_stock": true, "stock": null, "min_quantity": 1, "max_quantity": 1 },
        { "id": "c20dcd4c-7f79-4b2c-bdac-ab6e4a9094c6", "name": "341 Diamantes", "price": "2.24", "in_stock": true, "stock": null, "min_quantity": 1, "max_quantity": 1 },
        { "id": "da2cebe6-1c6e-4d5e-86d6-12c04aa2890a", "name": "572 Diamantes", "price": "3.65", "in_stock": true, "stock": null, "min_quantity": 1, "max_quantity": 1 },
        { "id": "044d65fb-5ad9-4814-94e0-ba18054fd52d", "name": "1166 Diamantes", "price": "6.99", "in_stock": true, "stock": null, "min_quantity": 1, "max_quantity": 1 },
        { "id": "1066f967-dd60-41c1-81f7-177ae9d61b61", "name": "2398 Diamantes", "price": "13.82", "in_stock": true, "stock": null, "min_quantity": 1, "max_quantity": 1 },
        { "id": "acbb69b7-f172-4ac6-abef-57557fc1fda0", "name": "6160 Diamantes", "price": "35.20", "in_stock": true, "stock": null, "min_quantity": 1, "max_quantity": 1 },
        { "id": "102e6646-d6f9-438e-a7ba-cfa2ae253dc0", "name": "Pase Booyah", "price": "2.10", "in_stock": true, "stock": null, "min_quantity": 1, "max_quantity": 1 }
      ]
    }
  }
  ```
- Nota: `GET /products/997dfcae-e36b-41c8-b57f-1449120e278c/offers` devuelve `404`; las ofertas vienen embebidas en `GET /products/{id}`.

### 2.3 Validación de ID de Jugador — `POST /products/{id}/validate`

- `GET` a `/validate` devuelve `405 Method Not Allowed`.
- **Request válido**:
  ```json
  { "fields": { "player_id": "2379867405" } }
  ```
- **Response `200` (jugador válido)**:
  ```json
  { "data": { "status": "valid", "player_name": "ᴵᵀᴾSEBAメLAU", "region": null } }
  ```
- **Response `200` (jugador inválido)**:
  ```json
  { "data": { "status": "invalid", "player_name": null, "region": null } }
  ```
- **Response `400` (body incorrecto)**:
  ```json
  { "error": { "code": "invalid_request", "message": "Envía los datos del jugador en fields, como texto." } }
  ```

### 2.4 Creación de Orden — `POST /orders`

- **Request**:
  ```json
  {
    "offer_id": "528241c6-90ab-426d-a197-2f7b4d60b39f",
    "fields": { "player_id": "2379867405" },
    "reference": "TEST_PROBE_001",
    "test": true
  }
  ```
- **Response `201` (creada en modo test)**:
  ```json
  {
    "data": {
      "id": "e2c465ae-1225-4ed5-b5d9-06dac03aecec",
      "test": true,
      "reference": "TEST_PROBE_001",
      "source": "api",
      "status": "completed",
      "type": "topup",
      "product": "Free Fire (LATAM)",
      "offer": "110 Diamantes",
      "quantity": 1,
      "unit_price": "0.75",
      "total": "0.75",
      "currency": "USDT",
      "fields": { "player_id": "2379867405" },
      "player_name": null,
      "codes": [],
      "fail_reason": null,
      "created_at": "2026-12-14T07:35:46.074Z",
      "completed_at": "2026-12-14T07:35:46.074Z"
    }
  }
  ```
- **Idempotencia**: Al enviar nuevamente `POST /orders` con el mismo `reference`, Recargazo devuelve `200 OK` con el **mismo** `id` de orden (`e2c465ae-1225-4ed5-b5d9-06dac03aecec`).
- **Errores reales observados**:
  - `400 invalid_request`: `"offer_id debe ser el id de un paquete (lo da GET /api/v1/products/{id})."`
  - `422 invalid_fields`: `"Completa el campo \"ID de jugador\"."`

### 2.5 Consulta de Orden — `GET /orders/{providerOrderId}`

- **Response `200`**: devuelve `{ "data": { ... } }` con el mismo esquema de la orden creada.

---

## 3. TODOs Explícitos (no cubiertos por descubrimiento sin saldo real)

- **TODO-1**: Confirmar código de error HTTP exacto (`402` vs `422`) cuando `POST /orders` se ejecuta con `test: false` y saldo insuficiente en la billetera USDT.
- **TODO-2**: Confirmar si Recargazo ofrece webhooks salientes para cambios de estado de órdenes asíncronas (`pending` -> `completed`/`failed`) o si se debe depender exclusivamente de polling con `getOrder()`.
- **TODO-3**: Confirmar límites exactos de rate-limiting por minuto en `POST /products/{id}/validate`.
