<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\CompanyPayment;
use App\Services\Billing\BillingRuleException;
use App\Services\Billing\BillingService;
use App\Services\Billing\StripeException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * Mi empresa → Mi suscripción: el dueño ve su plan, cuánto paga y sus pagos, y entra al
 * portal de Stripe para cambiar su tarjeta o descargar recibos.
 *
 *   GET  /api/company/billing
 *   POST /api/company/billing/portal
 */
class CompanyBillingController extends Controller
{
    public function __construct(protected BillingService $billing)
    {
    }

    public function show(Request $request): JsonResponse
    {
        $company = $request->user()->company;

        $payments = $company->payments()
            ->where('status', CompanyPayment::STATUS_PAID)
            ->latest('occurred_at')
            ->limit(12)
            ->get();

        return response()->json([
            'data' => [
                'billing_status' => $company->billing_status,
                'plan_label' => $company->billing_plan ? config("billing.plans.{$company->billing_plan}.label") : $company->plan,
                'billed_units' => $company->billed_units,
                'monthly_total' => $this->billing->monthlyTotal($company),
                'current_period_end' => $company->current_period_end?->toIso8601String(),
                'cancel_at_period_end' => (bool) $company->cancel_at_period_end,
                'can_manage' => $company->stripe_customer_id !== null && $this->billing->isConfigured(),
                'payments' => $payments->map(fn (CompanyPayment $p) => [
                    'id' => $p->id,
                    'amount' => (float) $p->amount,
                    'description' => $p->description,
                    'invoice_url' => $p->invoice_url,
                    'occurred_at' => $p->occurred_at?->toIso8601String(),
                ])->values(),
            ],
        ]);
    }

    public function portal(Request $request): JsonResponse
    {
        try {
            return response()->json(['data' => ['url' => $this->billing->portalUrl($request->user()->company)]]);
        } catch (BillingRuleException|StripeException $e) {
            return response()->json(['message' => $e->getMessage()], 422);
        }
    }
}
