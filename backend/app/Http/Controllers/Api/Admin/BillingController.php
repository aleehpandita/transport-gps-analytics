<?php

namespace App\Http\Controllers\Api\Admin;

use App\Http\Controllers\Controller;
use App\Models\Company;
use App\Models\CompanyPayment;
use App\Services\Billing\BillingRuleException;
use App\Services\Billing\BillingService;
use App\Services\Billing\StripeException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

/**
 * Panel de EkMira: cobros de nuestros clientes con Stripe.
 *
 *   GET  /api/admin/billing                                 resumen y una fila por empresa
 *   GET  /api/admin/companies/{company}/billing             detalle con su historial de pagos
 *   POST /api/admin/companies/{company}/billing/checkout    link de alta (pago inicial + mensualidad)
 *   POST /api/admin/companies/{company}/billing/portal      link al portal del cliente en Stripe
 *   POST /api/admin/companies/{company}/billing/cancel      {cancel: bool} cancelar al final del periodo, o deshacerlo
 *   POST /api/admin/companies/{company}/billing/units       {units} unidades que se cobran desde el siguiente mes
 */
class BillingController extends Controller
{
    public function __construct(protected BillingService $billing)
    {
    }

    public function index(): JsonResponse
    {
        $companies = Company::query()
            ->withCount('vehicles')
            ->with(['payments' => fn ($q) => $q->latest('occurred_at')])
            ->orderBy('name')
            ->get();

        $rows = $companies->map(fn (Company $c) => $this->row($c))->values();
        $live = $companies->filter(fn (Company $c) => $c->hasLiveSubscription());

        return response()->json([
            'data' => $rows,
            'summary' => [
                'stripe_configured' => $this->billing->isConfigured(),
                'active' => $live->count(),
                'past_due' => $companies->where('billing_status', Company::BILLING_PAST_DUE)->count(),
                'pending' => $companies->where('billing_status', Company::BILLING_PENDING)->count(),
                // Lo que entra al mes con las suscripciones vivas, con IVA
                'monthly_total' => round($live->sum(fn (Company $c) => $this->billing->monthlyTotal($c) ?? 0), 2),
                'collected_this_month' => round((float) CompanyPayment::where('status', CompanyPayment::STATUS_PAID)
                    ->where('occurred_at', '>=', now('America/Cancun')->startOfMonth()->utc())
                    ->sum('amount'), 2),
            ],
            'plans' => collect(config('billing.plans'))->map(fn ($plan, $key) => ['key' => $key] + $plan)->values(),
            'iva' => (float) config('billing.iva'),
        ]);
    }

    public function show(Company $company): JsonResponse
    {
        $company->loadCount('vehicles');
        $company->load(['payments' => fn ($q) => $q->latest('occurred_at')]);

        return response()->json([
            'data' => $this->row($company) + [
                'payments' => $company->payments->take(36)->map(fn (CompanyPayment $p) => $this->paymentRow($p))->values(),
            ],
        ]);
    }

    public function checkout(Request $request, Company $company): JsonResponse
    {
        $validated = $request->validate([
            'plan' => ['required', Rule::in(array_keys(config('billing.plans')))],
            'units' => ['required', 'integer', 'min:1', 'max:500'],
            'unit_price' => ['required', 'numeric', 'min:1', 'max:100000'],
            'installation_price' => ['required', 'numeric', 'min:0', 'max:100000'],
            'email' => ['required', 'email', 'max:190'],
        ]);

        return $this->run(fn () => $this->billing->createCheckout($company, $validated), $company);
    }

    public function portal(Company $company): JsonResponse
    {
        try {
            return response()->json(['data' => ['url' => $this->billing->portalUrl($company)]]);
        } catch (BillingRuleException|StripeException $e) {
            return response()->json(['message' => $e->getMessage()], 422);
        }
    }

    public function cancel(Request $request, Company $company): JsonResponse
    {
        $validated = $request->validate(['cancel' => ['required', 'boolean']]);

        return $this->run(fn () => $this->billing->setCancelAtPeriodEnd($company, $validated['cancel']), $company);
    }

    public function units(Request $request, Company $company): JsonResponse
    {
        $validated = $request->validate(['units' => ['required', 'integer', 'min:1', 'max:500']]);

        return $this->run(fn () => $this->billing->changeUnits($company, $validated['units']), $company);
    }

    /** Corre la acción y responde con la fila actualizada, o 422 con el mensaje para el panel */
    protected function run(callable $action, Company $company): JsonResponse
    {
        try {
            $updated = $action();
        } catch (BillingRuleException|StripeException $e) {
            return response()->json(['message' => $e->getMessage()], 422);
        }

        $updated->loadCount('vehicles');

        return response()->json(['data' => $this->row($updated)]);
    }

    protected function row(Company $company): array
    {
        $lastPayment = $company->relationLoaded('payments') ? $company->payments->first() : $company->payments()->latest('occurred_at')->first();
        $checkoutAlive = $company->checkout_url && $company->checkout_expires_at?->isFuture();

        return [
            'id' => $company->id,
            'name' => $company->name,
            'contact_email' => $company->contact_email,
            'status' => $company->status,
            'auto_suspended' => $company->auto_suspended_at !== null,
            'vehicles_count' => $company->vehicles_count,
            'billing_status' => $company->billing_status,
            'billing_plan' => $company->billing_plan,
            'plan_label' => $company->billing_plan ? config("billing.plans.{$company->billing_plan}.label") : $company->plan,
            'billed_units' => $company->billed_units,
            'unit_price' => $company->unit_price !== null ? (float) $company->unit_price : null,
            'installation_price' => $company->installation_price !== null ? (float) $company->installation_price : null,
            'monthly_total' => $this->billing->monthlyTotal($company),
            'cancel_at_period_end' => (bool) $company->cancel_at_period_end,
            'current_period_end' => $company->current_period_end?->toIso8601String(),
            'billing_started_at' => $company->billing_started_at?->toIso8601String(),
            'has_customer' => $company->stripe_customer_id !== null,
            'has_subscription' => $company->hasLiveSubscription(),
            'checkout_url' => $checkoutAlive ? $company->checkout_url : null,
            'checkout_expires_at' => $checkoutAlive ? $company->checkout_expires_at->toIso8601String() : null,
            'initial_total' => $checkoutAlive && $company->billed_units
                ? $this->billing->initialTotal($company->billed_units, (float) $company->unit_price, (float) $company->installation_price)
                : null,
            'last_payment' => $lastPayment ? $this->paymentRow($lastPayment) : null,
        ];
    }

    protected function paymentRow(CompanyPayment $payment): array
    {
        return [
            'id' => $payment->id,
            'status' => $payment->status,
            'amount' => (float) $payment->amount,
            'description' => $payment->description,
            'invoice_url' => $payment->invoice_url,
            'failure_message' => $payment->failure_message,
            'occurred_at' => $payment->occurred_at?->toIso8601String(),
        ];
    }
}
