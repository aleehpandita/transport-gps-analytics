<?php

namespace Tests\Feature;

use App\Models\Company;
use App\Models\CompanyPayment;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request as HttpRequest;
use Illuminate\Support\Facades\Http;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

/**
 * Cobros con Stripe: link de alta, avisos de Stripe (pagos, fallos, cancelación),
 * suspensión y reactivación automáticas, y lo que ve el dueño.
 */
class BillingTest extends TestCase
{
    use RefreshDatabase;

    protected const WEBHOOK_SECRET = 'whsec_prueba';

    protected Company $brandon;

    protected function setUp(): void
    {
        parent::setUp();

        $this->withHeader('Referer', 'http://localhost');
        config([
            'sanctum.stateful' => ['localhost'],
            'services.stripe' => ['secret' => 'sk_test_x', 'webhook_secret' => self::WEBHOOK_SECRET],
            'billing.success_url' => 'https://app.ekmira.com/pago-listo.html',
            'billing.cancel_url' => 'https://app.ekmira.com/pago-pendiente.html',
        ]);

        $this->brandon = Company::create(['name' => 'Brandon']);
    }

    protected function admin(): User
    {
        return User::factory()->create(['role' => User::ROLE_ADMIN]);
    }

    protected function fakeStripe(array $extra = []): void
    {
        Http::fake($extra + [
            'api.stripe.com/v1/customers' => Http::response(['id' => 'cus_123']),
            'api.stripe.com/v1/customers/*' => Http::response(['id' => 'cus_123']),
            'api.stripe.com/v1/checkout/sessions' => Http::response([
                'id' => 'cs_123',
                'url' => 'https://checkout.stripe.com/c/pay/cs_123',
                'expires_at' => now()->addDay()->timestamp,
            ]),
            'api.stripe.com/v1/billing_portal/sessions' => Http::response(['url' => 'https://billing.stripe.com/p/session/abc']),
        ]);
    }

    /** Un aviso de Stripe firmado como lo firma Stripe */
    protected function webhook(string $type, array $object, ?string $id = null, ?string $secret = null): TestResponse
    {
        $payload = json_encode(['id' => $id ?? 'evt_'.uniqid(), 'type' => $type, 'data' => ['object' => $object]]);
        $t = time();
        $signature = hash_hmac('sha256', "{$t}.{$payload}", $secret ?? self::WEBHOOK_SECRET);

        return $this->call('POST', '/api/stripe/webhook', [], [], [], [
            'CONTENT_TYPE' => 'application/json',
            'HTTP_STRIPE_SIGNATURE' => "t={$t},v1={$signature}",
        ], $payload);
    }

    protected function subscribed(array $attributes = []): Company
    {
        $this->brandon->update($attributes + [
            'stripe_customer_id' => 'cus_123',
            'stripe_subscription_id' => 'sub_123',
            'stripe_subscription_item_id' => 'si_123',
            'billing_status' => Company::BILLING_ACTIVE,
            'billing_plan' => 'founder',
            'billed_units' => 3,
            'unit_price' => 320,
            'installation_price' => 700,
        ]);

        return $this->brandon->fresh();
    }

    public function test_admin_generates_the_signup_link_with_initial_payment_and_monthly_fee(): void
    {
        $this->fakeStripe();

        $response = $this->actingAs($this->admin())->postJson("/api/admin/companies/{$this->brandon->id}/billing/checkout", [
            'plan' => 'normal',
            'units' => 3,
            'unit_price' => 350,
            'installation_price' => 1000,
            'email' => 'brandon@example.com',
        ]);

        $response->assertOk()
            ->assertJsonPath('data.checkout_url', 'https://checkout.stripe.com/c/pay/cs_123')
            ->assertJsonPath('data.billing_status', Company::BILLING_PENDING)
            // 3 × ($350 + $1,000) × 1.16
            ->assertJsonPath('data.initial_total', 4698)
            ->assertJsonPath('data.monthly_total', 1218);

        Http::assertSent(function (HttpRequest $request) {
            if ($request->url() !== 'https://api.stripe.com/v1/checkout/sessions') {
                return false;
            }
            $data = $request->data();

            return $data['mode'] === 'subscription'
                && $data['customer'] === 'cus_123'
                && $data['line_items'][0]['price_data']['unit_amount'] == 40600
                && $data['line_items'][0]['price_data']['recurring']['interval'] === 'month'
                && $data['line_items'][0]['quantity'] == 3
                && $data['line_items'][1]['price_data']['unit_amount'] == 116000
                && !isset($data['line_items'][1]['price_data']['recurring'])
                && $data['metadata']['company_id'] == $this->brandon->id;
        });

        $company = $this->brandon->fresh();
        $this->assertSame('cus_123', $company->stripe_customer_id);
        $this->assertSame('BASE', $company->plan);
        $this->assertSame('350.00', (string) $company->monthly_price);
    }

    public function test_without_installation_only_the_monthly_fee_is_charged(): void
    {
        $this->fakeStripe();

        $this->actingAs($this->admin())->postJson("/api/admin/companies/{$this->brandon->id}/billing/checkout", [
            'plan' => 'founder', 'units' => 2, 'unit_price' => 320, 'installation_price' => 0, 'email' => 'a@b.com',
        ])->assertOk();

        Http::assertSent(fn (HttpRequest $r) => $r->url() === 'https://api.stripe.com/v1/checkout/sessions'
            && count($r->data()['line_items']) === 1);
    }

    public function test_no_second_signup_link_while_the_subscription_is_live(): void
    {
        $this->fakeStripe();
        $this->subscribed();

        $this->actingAs($this->admin())->postJson("/api/admin/companies/{$this->brandon->id}/billing/checkout", [
            'plan' => 'founder', 'units' => 3, 'unit_price' => 320, 'installation_price' => 700, 'email' => 'a@b.com',
        ])->assertStatus(422)->assertJsonPath('message', fn ($m) => str_contains($m, 'ya tiene una suscripción'));

        Http::assertNothingSent();
    }

    public function test_a_clear_message_when_stripe_is_not_configured(): void
    {
        config(['services.stripe.secret' => null]);

        $this->actingAs($this->admin())->postJson("/api/admin/companies/{$this->brandon->id}/billing/checkout", [
            'plan' => 'founder', 'units' => 3, 'unit_price' => 320, 'installation_price' => 700, 'email' => 'a@b.com',
        ])->assertStatus(422)->assertJsonPath('message', fn ($m) => str_contains($m, 'STRIPE_SECRET'));
    }

    public function test_only_admins_see_billing(): void
    {
        $owner = User::factory()->create(['role' => User::ROLE_OWNER, 'company_id' => $this->brandon->id]);

        $this->actingAs($owner)->getJson('/api/admin/billing')->assertForbidden();
        $this->actingAs($this->admin())->getJson('/api/admin/billing')->assertOk()->assertJsonPath('summary.stripe_configured', true);
    }

    public function test_webhook_rejects_a_bad_signature(): void
    {
        $this->webhook('invoice.paid', ['id' => 'in_1', 'customer' => 'cus_123'], secret: 'otro')->assertStatus(400);
        $this->assertDatabaseCount('company_payments', 0);
    }

    public function test_paying_at_checkout_activates_the_subscription(): void
    {
        $this->brandon->update(['stripe_customer_id' => 'cus_123', 'billing_status' => Company::BILLING_PENDING, 'checkout_url' => 'x', 'checkout_expires_at' => now()->addDay()]);

        $this->webhook('checkout.session.completed', [
            'id' => 'cs_123', 'mode' => 'subscription', 'payment_status' => 'paid',
            'customer' => 'cus_123', 'subscription' => 'sub_123',
            'client_reference_id' => (string) $this->brandon->id,
        ])->assertOk();

        $company = $this->brandon->fresh();
        $this->assertSame(Company::BILLING_ACTIVE, $company->billing_status);
        $this->assertSame('sub_123', $company->stripe_subscription_id);
        $this->assertNull($company->checkout_url);
        $this->assertNotNull($company->billing_started_at);
    }

    public function test_a_paid_invoice_is_recorded_once_even_if_stripe_sends_it_twice(): void
    {
        $this->subscribed();
        $invoice = [
            'id' => 'in_1', 'customer' => 'cus_123', 'subscription' => 'sub_123',
            'amount_paid' => 469800, 'currency' => 'mxn', 'billing_reason' => 'subscription_create',
            'hosted_invoice_url' => 'https://invoice.stripe.com/i/1',
            'status_transitions' => ['paid_at' => now()->timestamp],
            'lines' => ['data' => [['period' => ['end' => now()->addMonth()->timestamp]]]],
        ];

        $this->webhook('invoice.paid', $invoice, 'evt_1')->assertOk();
        $this->webhook('invoice.paid', $invoice, 'evt_1')->assertOk()->assertJsonPath('message', 'Ya se había procesado.');

        $this->assertDatabaseCount('company_payments', 1);
        $payment = CompanyPayment::first();
        $this->assertSame('4698.00', (string) $payment->amount);
        $this->assertSame('Pago inicial', $payment->description);
        $this->assertNotNull($this->brandon->fresh()->current_period_end);
    }

    public function test_failed_payment_then_unpaid_suspends_and_paying_reactivates(): void
    {
        $this->subscribed();

        $this->webhook('invoice.payment_failed', [
            'id' => 'in_2', 'customer' => 'cus_123', 'subscription' => 'sub_123', 'amount_due' => 121800,
            'billing_reason' => 'subscription_cycle', 'next_payment_attempt' => now()->addDays(3)->timestamp, 'created' => now()->timestamp,
        ])->assertOk();

        $this->assertSame(Company::BILLING_PAST_DUE, $this->brandon->fresh()->billing_status);
        $this->assertSame(CompanyPayment::STATUS_FAILED, CompanyPayment::first()->status);
        $this->assertSame(Company::STATUS_ACTIVE, $this->brandon->fresh()->status, 'Mientras Stripe reintenta, sigue activa');

        // Se acabaron los reintentos: Stripe deja la suscripción sin pagar
        $this->webhook('customer.subscription.updated', [
            'id' => 'sub_123', 'customer' => 'cus_123', 'status' => 'unpaid',
            'items' => ['data' => [['id' => 'si_123', 'quantity' => 3, 'price' => ['recurring' => ['interval' => 'month']]]]],
        ])->assertOk();

        $company = $this->brandon->fresh();
        $this->assertSame(Company::STATUS_SUSPENDED, $company->status);
        $this->assertNotNull($company->auto_suspended_at);

        // Actualiza su tarjeta y paga
        $this->webhook('invoice.paid', [
            'id' => 'in_2', 'customer' => 'cus_123', 'subscription' => 'sub_123', 'amount_paid' => 121800,
            'billing_reason' => 'subscription_cycle', 'status_transitions' => ['paid_at' => now()->timestamp], 'lines' => ['data' => []],
        ])->assertOk();

        $company = $this->brandon->fresh();
        $this->assertSame(Company::STATUS_ACTIVE, $company->status);
        $this->assertNull($company->auto_suspended_at);
        $this->assertSame(Company::BILLING_ACTIVE, $company->billing_status);
        $this->assertSame(CompanyPayment::STATUS_PAID, CompanyPayment::first()->status, 'La misma factura pasa de fallida a pagada');
    }

    public function test_a_manual_suspension_is_not_lifted_by_a_payment(): void
    {
        $this->subscribed(['status' => Company::STATUS_SUSPENDED]);

        $this->webhook('invoice.paid', [
            'id' => 'in_3', 'customer' => 'cus_123', 'subscription' => 'sub_123', 'amount_paid' => 121800,
            'status_transitions' => ['paid_at' => now()->timestamp], 'lines' => ['data' => []],
        ])->assertOk();

        $this->assertSame(Company::STATUS_SUSPENDED, $this->brandon->fresh()->status);
    }

    public function test_a_canceled_subscription_suspends_the_company(): void
    {
        $this->subscribed();

        $this->webhook('customer.subscription.deleted', [
            'id' => 'sub_123', 'customer' => 'cus_123', 'status' => 'canceled', 'items' => ['data' => []],
        ])->assertOk();

        $company = $this->brandon->fresh();
        $this->assertSame(Company::BILLING_CANCELED, $company->billing_status);
        $this->assertSame(Company::STATUS_SUSPENDED, $company->status);
    }

    public function test_a_late_incomplete_notice_does_not_undo_an_active_subscription(): void
    {
        $this->subscribed();

        $this->webhook('customer.subscription.created', [
            'id' => 'sub_123', 'customer' => 'cus_123', 'status' => 'incomplete',
            'items' => ['data' => [['id' => 'si_123', 'quantity' => 3, 'price' => ['recurring' => ['interval' => 'month']]]]],
        ])->assertOk();

        $this->assertSame(Company::BILLING_ACTIVE, $this->brandon->fresh()->billing_status);
    }

    public function test_admin_changes_units_from_the_next_charge(): void
    {
        $this->subscribed();
        $this->fakeStripe(['api.stripe.com/v1/subscription_items/*' => Http::response(['id' => 'si_123', 'quantity' => 4])]);

        $this->actingAs($this->admin())->postJson("/api/admin/companies/{$this->brandon->id}/billing/units", ['units' => 4])
            ->assertOk()
            ->assertJsonPath('data.billed_units', 4)
            // 4 × $320 × 1.16
            ->assertJsonPath('data.monthly_total', 1484.8);

        Http::assertSent(fn (HttpRequest $r) => $r->url() === 'https://api.stripe.com/v1/subscription_items/si_123'
            && $r->data()['quantity'] == 4
            && $r->data()['proration_behavior'] === 'none');
    }

    public function test_admin_schedules_and_undoes_a_cancellation(): void
    {
        $this->subscribed();
        $this->fakeStripe(['api.stripe.com/v1/subscriptions/*' => Http::response([
            'id' => 'sub_123', 'customer' => 'cus_123', 'status' => 'active', 'cancel_at_period_end' => true,
            'items' => ['data' => [['id' => 'si_123', 'quantity' => 3, 'current_period_end' => now()->addDays(10)->timestamp, 'price' => ['recurring' => ['interval' => 'month']]]]],
        ])]);

        $this->actingAs($this->admin())->postJson("/api/admin/companies/{$this->brandon->id}/billing/cancel", ['cancel' => true])
            ->assertOk()
            ->assertJsonPath('data.cancel_at_period_end', true);

        Http::assertSent(fn (HttpRequest $r) => $r->url() === 'https://api.stripe.com/v1/subscriptions/sub_123'
            && $r->data()['cancel_at_period_end'] === 'true');
        $this->assertSame(Company::STATUS_ACTIVE, $this->brandon->fresh()->status, 'Sigue activa hasta que termine el periodo pagado');
    }

    public function test_owner_sees_their_subscription_and_opens_the_portal(): void
    {
        $this->subscribed();
        $this->fakeStripe();
        CompanyPayment::create([
            'company_id' => $this->brandon->id, 'stripe_invoice_id' => 'in_1', 'status' => 'paid',
            'amount' => 1113.6, 'description' => 'Mensualidad', 'occurred_at' => now(),
        ]);
        $owner = User::factory()->create(['role' => User::ROLE_OWNER, 'company_id' => $this->brandon->id]);
        $viewer = User::factory()->create(['role' => User::ROLE_VIEWER, 'company_id' => $this->brandon->id]);

        $this->actingAs($owner)->getJson('/api/company/billing')
            ->assertOk()
            ->assertJsonPath('data.plan_label', 'BASE fundador')
            ->assertJsonPath('data.monthly_total', 1113.6)
            ->assertJsonPath('data.can_manage', true)
            ->assertJsonCount(1, 'data.payments');

        $this->actingAs($owner)->postJson('/api/company/billing/portal')
            ->assertOk()
            ->assertJsonPath('data.url', 'https://billing.stripe.com/p/session/abc');

        $this->actingAs($viewer)->getJson('/api/company/billing')->assertForbidden();
    }
}
