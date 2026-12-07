# Cobros con Stripe

El panel cobra la suscripción de cada cliente con Stripe: el cliente registra su tarjeta
una sola vez y Stripe le cobra cada mes, solo. Todo se administra en **Cobros** (`#/cobros`,
solo admins).

## Cómo funciona

1. En **Cobros**, eliges la empresa y le das **Dar de alta el cobro**: plan (fundador o
   normal), unidades, precios por unidad sin IVA (se llenan con los de lista y se pueden
   cambiar para un trato especial), si se cobra la instalación y el correo del cliente.
2. Se genera un **link de pago** que dura 24 horas. Se lo mandas por WhatsApp o correo.
3. El cliente lo abre, mete su tarjeta y paga el **pago inicial**: instalación + primer mes,
   con IVA, en un solo cargo. Al terminar ve la página `pago-listo.html`.
4. Desde ahí Stripe cobra la **mensualidad** cada mes, en la misma fecha del primer pago.
5. Stripe avisa al panel de cada cosa (`POST /api/stripe/webhook`):
   - Pago hecho → se guarda en el historial con su recibo.
   - Cobro fallido → la empresa queda en "Cobro fallido" y Stripe lo reintenta. **Sigue
     activa** mientras tanto.
   - Se acaban los reintentos (sin pagar) o se cancela → la empresa **se suspende sola** y
     ya no puede entrar al panel.
   - Paga después (por ejemplo, actualizó su tarjeta) → **se reactiva sola**.
   - Una empresa que suspendiste a mano en Clientes no se reactiva con un pago.

Acciones con la suscripción activa:

- **Link para cambiar tarjeta**: portal de Stripe donde el cliente cambia su tarjeta y
  descarga recibos. El dueño también lo tiene en **Mi empresa → Mi suscripción**.
- **Cambiar unidades**: el nuevo monto aplica desde el siguiente cobro, sin prorrateos.
  La instalación de la unidad nueva se cobra aparte.
- **Cancelar al terminar el periodo**: sigue activa hasta la fecha que ya pagó y después
  se suspende sola. Se puede deshacer antes de esa fecha.

Los montos en Stripe ya llevan IVA (16 %). Los precios de lista están en
`backend/config/billing.php`.

**Facturas (CFDI):** Stripe no factura en México. El recibo de Stripe es solo un
comprobante de pago; la factura la sigue haciendo el contador con cada pago del historial.

## Configurar Stripe (una sola vez)

La cuenta de Stripe va a nombre de quien da de alta EkMira (hoy Iván, persona física con
actividad empresarial). Primero todo en **modo de prueba**; al final se repite con las
llaves reales.

### 1. Llaves de la API

Dashboard de Stripe → Desarrolladores → Claves de API → copia la **clave secreta**
(`sk_test_…` en prueba, `sk_live_…` en real).

### 2. Webhook

Desarrolladores → Webhooks → Agregar destino:

- URL: `https://app.ekmira.com/api/stripe/webhook`
- Eventos:
  - `checkout.session.completed`
  - `invoice.paid`
  - `invoice.payment_failed`
  - `customer.subscription.created`
  - `customer.subscription.updated`
  - `customer.subscription.deleted`

Copia el **secreto de firma** (`whsec_…`).

### 3. En el servidor

En `/var/www/ekmira/backend/.env`:

```
STRIPE_SECRET=sk_test_...
STRIPE_WEBHOOK_SECRET=whsec_...
```

Y después:

```
cd /var/www/ekmira/backend
sudo -u www-data php artisan config:cache
sudo systemctl reload php8.3-fpm
```

### 4. Cobros fallidos

Configuración → Billing → Suscripciones y correos → Administrar pagos fallidos:

- Reintentos: los recomendados por Stripe (Smart Retries), unas 2 semanas.
- Si fallan todos los reintentos: **marcar la suscripción como no pagada** (unpaid). Así
  el panel suspende a la empresa y, si paga después, se reactiva con la misma suscripción.
- Activa los correos al cliente: pago fallido y tarjeta por vencer.

### 5. Portal del cliente

Configuración → Billing → Portal del cliente:

- Activar: actualizar método de pago e historial de facturas.
- **Desactivar: cancelar suscripciones** y cambiar de plan. Hay plazo mínimo, así que
  las cancelaciones las hacemos nosotros desde Cobros.

### 6. Datos públicos

Configuración → Datos públicos de la empresa: nombre **EkMira**, descriptor en el estado
de cuenta `EKMIRA`, correo `contacto@ekmira.com`.

### 7. Probar

Con las llaves de prueba, genera un link para una empresa de prueba y paga con la
tarjeta `4242 4242 4242 4242` (cualquier fecha futura y cualquier CVC). Debe aparecer
"Al corriente" y el pago en el historial. Para probar la mensualidad y un cobro fallido
sin esperar un mes, Stripe tiene "relojes de prueba" (Billing → Test clocks).

Cuando todo funcione, cambia a las llaves reales: crea otra vez el webhook en modo real
(tiene otro `whsec_…`), pon las dos llaves `live` en el `.env` y repite el paso 3.

## Código

- `app/Services/Billing/StripeClient.php`: llamadas a la API de Stripe con el `Http` de
  Laravel (sin SDK).
- `app/Services/Billing/BillingService.php`: link de alta, portal, unidades, cancelación y
  qué hacer con cada aviso de Stripe.
- `app/Http/Controllers/Api/StripeWebhookController.php`: revisa la firma y procesa cada
  aviso una sola vez (`stripe_webhook_events`).
- `app/Http/Controllers/Api/Admin/BillingController.php` y `CompanyBillingController.php`.
- Pruebas: `tests/Feature/BillingTest.php`.
- Panel: `frontend/src/components/BillingView.tsx` y "Mi suscripción" en
  `CompanyUsersView.tsx`.
