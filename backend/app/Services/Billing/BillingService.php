<?php

namespace App\Services\Billing;

use App\Models\Company;
use App\Models\CompanyPayment;
use Illuminate\Support\Arr;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;

/**
 * Cobro recurrente de EkMira con Stripe.
 *
 * Alta: el admin genera un link de pago para la empresa (plan, unidades, precios). El
 * cliente lo abre, registra su tarjeta una vez y paga ahí mismo el pago inicial:
 * instalación + primer mes. Stripe cobra la mensualidad cada mes en la misma fecha.
 *
 * Después todo llega por los avisos de Stripe (handleEvent): cada pago se guarda en
 * company_payments; si un cobro falla queda "past_due" mientras Stripe reintenta, y si al
 * final la suscripción queda sin pagar o se cancela, la empresa se suspende sola. Cuando
 * vuelve a pagar se reactiva sola. Una suspensión hecha a mano nunca la quita un pago.
 */
class BillingService
{
    public function __construct(protected StripeClient $stripe)
    {
    }

    public function isConfigured(): bool
    {
        return $this->stripe->isConfigured();
    }

    /** Precios de lista del plan (por unidad, sin IVA) */
    public function planDefaults(string $plan): array
    {
        return config("billing.plans.{$plan}") ?? throw new BillingRuleException('Ese plan no existe.');
    }

    /** Pesos sin IVA → centavos con IVA, que es como Stripe recibe los montos */
    public function centsWithIva(float $amount): int
    {
        return (int) round($amount * (1 + (float) config('billing.iva')) * 100);
    }

    /** Lo que se le cobra cada mes, con IVA */
    public function monthlyTotal(Company $company): ?float
    {
        if ($company->billed_units === null || $company->unit_price === null) {
            return null;
        }

        return round($company->billed_units * $this->centsWithIva((float) $company->unit_price) / 100, 2);
    }

    /** El pago inicial: primer mes + instalación (si se cobra), con IVA */
    public function initialTotal(int $units, float $unitPrice, float $installationPrice): float
    {
        return round($units * ($this->centsWithIva($unitPrice) + $this->centsWithIva($installationPrice)) / 100, 2);
    }

    /**
     * Genera el link de la página de pago de Stripe para dar de alta la suscripción.
     *
     * @param  array{plan: string, units: int, unit_price: float, installation_price: float, email: string}  $input
     *         installation_price 0 = no se cobra instalación
     */
    public function createCheckout(Company $company, array $input): Company
    {
        if ($company->hasLiveSubscription()) {
            throw new BillingRuleException('Esta empresa ya tiene una suscripción activa. Para cambiar unidades usa "Cambiar unidades".');
        }

        $plan = $this->planDefaults($input['plan']);
        $units = (int) $input['units'];
        $unitPrice = (float) $input['unit_price'];
        $installationPrice = (float) $input['installation_price'];
        $names = config('billing.product_names');

        $customerId = $this->ensureCustomer($company, $input['email']);

        // Un link anterior que no se usó se cancela, para que no paguen dos veces
        if ($company->checkout_session_id && $company->checkout_expires_at?->isFuture()) {
            try {
                $this->stripe->expireCheckoutSession($company->checkout_session_id);
            } catch (StripeException) {
                // Ya estaba pagado o vencido: no importa
            }
        }

        $lineItems = [[
            'price_data' => [
                'currency' => config('billing.currency'),
                'unit_amount' => $this->centsWithIva($unitPrice),
                'recurring' => ['interval' => 'month'],
                'product_data' => ['name' => $names['subscription']],
            ],
            'quantity' => $units,
        ]];

        // En una suscripción, un concepto sin "recurring" se cobra una sola vez, en el
        // primer pago. Así el pago inicial es instalación + primer mes en un solo cargo.
        if ($installationPrice > 0) {
            $lineItems[] = [
                'price_data' => [
                    'currency' => config('billing.currency'),
                    'unit_amount' => $this->centsWithIva($installationPrice),
                    'product_data' => ['name' => $names['installation']],
                ],
                'quantity' => $units,
            ];
        }

        $session = $this->stripe->createCheckoutSession([
            'mode' => 'subscription',
            'customer' => $customerId,
            'client_reference_id' => (string) $company->id,
            'line_items' => $lineItems,
            'locale' => 'es-419',
            'metadata' => ['company_id' => (string) $company->id],
            'subscription_data' => [
                'description' => "{$plan['label']} · {$company->name}",
                'metadata' => ['company_id' => (string) $company->id, 'plan' => $input['plan']],
            ],
            'success_url' => config('billing.success_url'),
            'cancel_url' => config('billing.cancel_url'),
        ]);

        $company->fill([
            'billing_plan' => $input['plan'],
            'plan' => $plan['label'],
            'billed_units' => $units,
            'unit_price' => $unitPrice,
            'monthly_price' => $unitPrice,
            'installation_price' => $installationPrice,
            'checkout_session_id' => $session['id'] ?? null,
            'checkout_url' => $session['url'] ?? null,
            'checkout_expires_at' => isset($session['expires_at']) ? Carbon::createFromTimestamp($session['expires_at']) : now()->addDay(),
            'contact_email' => $company->contact_email ?: $input['email'],
        ]);

        // Si ya pagaba antes (suscripción cancelada), se queda como está hasta que pague
        if (in_array($company->billing_status, [Company::BILLING_NONE, Company::BILLING_PENDING], true)) {
            $company->billing_status = Company::BILLING_PENDING;
        }

        $company->save();

        return $company;
    }

    /** Link al portal de Stripe: el cliente cambia su tarjeta y descarga sus recibos */
    public function portalUrl(Company $company): string
    {
        if (!$company->stripe_customer_id) {
            throw new BillingRuleException('Esta empresa todavía no tiene una cuenta de cobro en Stripe.');
        }

        $session = $this->stripe->createPortalSession([
            'customer' => $company->stripe_customer_id,
            'return_url' => config('billing.portal_return_url'),
        ]);

        return $session['url'];
    }

    /**
     * Cancelar al final del periodo ya pagado (true) o deshacer esa cancelación (false).
     * La suspensión llega sola con el aviso de Stripe cuando termina el periodo.
     */
    public function setCancelAtPeriodEnd(Company $company, bool $cancel): Company
    {
        $this->requireSubscription($company);

        $subscription = $this->stripe->updateSubscription($company->stripe_subscription_id, [
            'cancel_at_period_end' => $cancel,
        ]);

        $this->syncSubscription($company, $subscription);

        return $company->fresh();
    }

    /**
     * Unidades que se cobran cada mes. El cambio aplica desde el siguiente cobro, sin
     * prorrateos: así el cliente ve siempre el mismo monto que en su cotización.
     */
    public function changeUnits(Company $company, int $units): Company
    {
        $this->requireSubscription($company);

        $itemId = $company->stripe_subscription_item_id;
        if (!$itemId) {
            $subscription = $this->stripe->retrieveSubscription($company->stripe_subscription_id);
            $itemId = $this->recurringItem($subscription)['id'] ?? null;
        }
        if (!$itemId) {
            throw new BillingRuleException('No se encontró la mensualidad en la suscripción de Stripe.');
        }

        $this->stripe->updateSubscriptionItem($itemId, [
            'quantity' => $units,
            'proration_behavior' => 'none',
        ]);

        $company->update(['billed_units' => $units, 'stripe_subscription_item_id' => $itemId]);

        return $company->fresh();
    }

    /**
     * Un aviso de Stripe ya verificado. Lo que no nos importa se ignora.
     */
    public function handleEvent(array $event): void
    {
        $object = Arr::get($event, 'data.object', []);

        match ($event['type'] ?? null) {
            'checkout.session.completed' => $this->onCheckoutCompleted($object),
            'invoice.paid' => $this->onInvoicePaid($object),
            'invoice.payment_failed' => $this->onInvoiceFailed($object),
            'customer.subscription.created',
            'customer.subscription.updated',
            'customer.subscription.deleted' => $this->onSubscriptionChanged($object),
            default => null,
        };
    }

    protected function onCheckoutCompleted(array $session): void
    {
        if (($session['mode'] ?? null) !== 'subscription') {
            return;
        }

        $company = $this->findCompany($session);
        if (!$company) {
            return;
        }

        $paid = in_array($session['payment_status'] ?? null, ['paid', 'no_payment_required'], true);

        $company->fill([
            'stripe_customer_id' => $session['customer'] ?? $company->stripe_customer_id,
            'stripe_subscription_id' => $session['subscription'] ?? $company->stripe_subscription_id,
            'billing_status' => $paid ? Company::BILLING_ACTIVE : $company->billing_status,
            'billing_started_at' => $company->billing_started_at ?? now(),
            'checkout_session_id' => null,
            'checkout_url' => null,
            'checkout_expires_at' => null,
        ]);
        $company->save();

        if ($paid) {
            $this->reactivateIfAutoSuspended($company);
        }
    }

    protected function onInvoicePaid(array $invoice): void
    {
        $company = $this->findCompany($invoice);
        if (!$company) {
            return;
        }

        $this->recordPayment($company, $invoice, CompanyPayment::STATUS_PAID);

        $periodEnd = collect(Arr::get($invoice, 'lines.data', []))->max(fn ($line) => Arr::get($line, 'period.end'));
        if ($periodEnd) {
            $company->current_period_end = Carbon::createFromTimestamp($periodEnd);
        }
        if ($this->belongsToCurrentSubscription($company, $invoice)) {
            $company->billing_status = Company::BILLING_ACTIVE;
        }
        $company->save();

        $this->reactivateIfAutoSuspended($company);
    }

    protected function onInvoiceFailed(array $invoice): void
    {
        $company = $this->findCompany($invoice);
        if (!$company) {
            return;
        }

        $this->recordPayment($company, $invoice, CompanyPayment::STATUS_FAILED);

        if ($this->belongsToCurrentSubscription($company, $invoice) && $company->billing_status === Company::BILLING_ACTIVE) {
            $company->update(['billing_status' => Company::BILLING_PAST_DUE]);
        }
    }

    protected function onSubscriptionChanged(array $subscription): void
    {
        $company = $this->findCompany($subscription);
        if ($company) {
            $this->syncSubscription($company, $subscription);
        }
    }

    /**
     * Copia a la empresa el estado de su suscripción y suspende o reactiva según toque.
     */
    protected function syncSubscription(Company $company, array $subscription): void
    {
        $id = $subscription['id'] ?? null;
        $status = $this->mapStatus($subscription['status'] ?? '');

        // El aviso de una suscripción vieja (ya reemplazada por otra) no cambia nada
        if ($company->stripe_subscription_id && $company->stripe_subscription_id !== $id) {
            if ($status !== Company::BILLING_ACTIVE) {
                return;
            }
        }

        // Los avisos pueden llegar desordenados: el "creada, sin pagar" de la página de pago
        // puede llegar después del "pagada". No se regresa de activa a pendiente.
        if ($status === Company::BILLING_PENDING && $company->billing_status === Company::BILLING_ACTIVE) {
            $status = Company::BILLING_ACTIVE;
        }

        $item = $this->recurringItem($subscription);
        // Desde la versión 2025-03 de la API, el periodo viene en cada concepto
        $periodEnd = $subscription['current_period_end'] ?? ($item['current_period_end'] ?? null);

        $company->fill([
            'stripe_subscription_id' => $id,
            'stripe_customer_id' => $subscription['customer'] ?? $company->stripe_customer_id,
            'stripe_subscription_item_id' => $item['id'] ?? $company->stripe_subscription_item_id,
            'billed_units' => $item['quantity'] ?? $company->billed_units,
            'billing_status' => $status,
            'cancel_at_period_end' => (bool) ($subscription['cancel_at_period_end'] ?? false),
            'current_period_end' => $periodEnd ? Carbon::createFromTimestamp($periodEnd) : $company->current_period_end,
        ]);
        $company->save();

        if (in_array($status, [Company::BILLING_UNPAID, Company::BILLING_CANCELED], true)) {
            $this->autoSuspend($company);
        } elseif ($status === Company::BILLING_ACTIVE) {
            $this->reactivateIfAutoSuspended($company);
        }
    }

    protected function mapStatus(string $stripeStatus): string
    {
        return match ($stripeStatus) {
            'active', 'trialing' => Company::BILLING_ACTIVE,
            'past_due' => Company::BILLING_PAST_DUE,
            'unpaid', 'paused' => Company::BILLING_UNPAID,
            'canceled', 'incomplete_expired' => Company::BILLING_CANCELED,
            default => Company::BILLING_PENDING, // incomplete: todavía no paga el primer cobro
        };
    }

    protected function recordPayment(Company $company, array $invoice, string $status): void
    {
        $invoiceId = $invoice['id'] ?? null;
        if (!$invoiceId) {
            return;
        }

        $existing = CompanyPayment::where('stripe_invoice_id', $invoiceId)->first();
        // Los avisos pueden llegar desordenados: un "falló" viejo no tapa un pago ya hecho
        if ($existing?->status === CompanyPayment::STATUS_PAID && $status === CompanyPayment::STATUS_FAILED) {
            return;
        }

        $paid = $status === CompanyPayment::STATUS_PAID;
        $occurredAt = $paid
            ? (Arr::get($invoice, 'status_transitions.paid_at') ?? $invoice['created'] ?? null)
            : ($invoice['created'] ?? null);
        // Del intento que falló, Stripe dice cuándo vuelve a intentar
        $nextAttempt = $invoice['next_payment_attempt'] ?? null;

        CompanyPayment::updateOrCreate(
            ['stripe_invoice_id' => $invoiceId],
            [
                'company_id' => $company->id,
                'status' => $status,
                'amount' => round(($paid ? ($invoice['amount_paid'] ?? 0) : ($invoice['amount_due'] ?? 0)) / 100, 2),
                'currency' => $invoice['currency'] ?? config('billing.currency'),
                'description' => $this->describe($invoice['billing_reason'] ?? null),
                'invoice_url' => $invoice['hosted_invoice_url'] ?? null,
                'failure_message' => $paid ? null : ($nextAttempt
                    ? 'Tarjeta rechazada. Stripe lo reintenta el '.Carbon::createFromTimestamp($nextAttempt)->tz('America/Cancun')->format('d/m/Y')
                    : 'Tarjeta rechazada. Ya no hay más reintentos.'),
                'occurred_at' => $occurredAt ? Carbon::createFromTimestamp($occurredAt) : now(),
            ],
        );
    }

    protected function describe(?string $billingReason): string
    {
        return match ($billingReason) {
            'subscription_create' => 'Pago inicial',
            'subscription_cycle' => 'Mensualidad',
            'subscription_update' => 'Ajuste de la suscripción',
            default => 'Cobro',
        };
    }

    protected function autoSuspend(Company $company): void
    {
        if ($company->status !== Company::STATUS_ACTIVE) {
            return;
        }

        $company->update(['status' => Company::STATUS_SUSPENDED, 'auto_suspended_at' => now()]);
        Log::info("Cobros: empresa {$company->id} ({$company->name}) suspendida por falta de pago o cancelación.");
    }

    protected function reactivateIfAutoSuspended(Company $company): void
    {
        if ($company->status !== Company::STATUS_SUSPENDED || $company->auto_suspended_at === null) {
            return;
        }

        $company->update(['status' => Company::STATUS_ACTIVE, 'auto_suspended_at' => null]);
        Log::info("Cobros: empresa {$company->id} ({$company->name}) reactivada al recibir su pago.");
    }

    /**
     * La empresa del aviso: por el id que mandamos en metadata o por su cliente de Stripe.
     */
    protected function findCompany(array $object): ?Company
    {
        $companyId = Arr::get($object, 'metadata.company_id')
            ?? Arr::get($object, 'client_reference_id')
            ?? Arr::get($object, 'subscription_details.metadata.company_id')
            ?? Arr::get($object, 'parent.subscription_details.metadata.company_id');

        $company = $companyId ? Company::find((int) $companyId) : null;

        if (!$company && !empty($object['customer'])) {
            $company = Company::where('stripe_customer_id', $object['customer'])->first();
        }

        if (!$company) {
            Log::warning('Cobros: aviso de Stripe sin empresa conocida', ['object' => $object['id'] ?? null]);
        }

        return $company;
    }

    /** ¿La factura es de la suscripción que hoy tiene la empresa? */
    protected function belongsToCurrentSubscription(Company $company, array $invoice): bool
    {
        $subscriptionId = $invoice['subscription']
            ?? Arr::get($invoice, 'parent.subscription_details.subscription');

        return $subscriptionId === null
            || $company->stripe_subscription_id === null
            || $company->stripe_subscription_id === $subscriptionId;
    }

    /** El concepto que se cobra cada mes (la instalación no se repite y no aparece aquí) */
    protected function recurringItem(array $subscription): ?array
    {
        return collect(Arr::get($subscription, 'items.data', []))
            ->first(fn ($item) => Arr::get($item, 'price.recurring') !== null)
            ?? Arr::get($subscription, 'items.data.0');
    }

    protected function ensureCustomer(Company $company, string $email): string
    {
        $params = [
            'email' => $email,
            'name' => $company->legal_name ?: $company->name,
            'metadata' => ['company_id' => (string) $company->id],
        ];

        if ($company->stripe_customer_id) {
            $this->stripe->updateCustomer($company->stripe_customer_id, $params);

            return $company->stripe_customer_id;
        }

        $customer = $this->stripe->createCustomer($params);
        $company->update(['stripe_customer_id' => $customer['id']]);

        return $customer['id'];
    }

    protected function requireSubscription(Company $company): void
    {
        if (!$company->stripe_subscription_id || $company->billing_status === Company::BILLING_CANCELED) {
            throw new BillingRuleException('Esta empresa no tiene una suscripción activa.');
        }
    }
}
