<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Cobro recurrente con Stripe.
 *
 * Cada empresa puede tener un cliente y una suscripción de Stripe. El cliente registra su
 * tarjeta una sola vez en la página de pago de Stripe; de ahí en adelante Stripe cobra
 * solo cada mes y nos avisa por webhook. Con esos avisos se guarda cada pago y, si al
 * final no paga, la empresa se suspende sola (y se reactiva sola cuando paga).
 *
 *   billing_status: none (sin suscripción), pending (se generó el link y no ha pagado),
 *                   active, past_due (falló un cobro, Stripe reintenta), unpaid, canceled
 *   billing_plan:   founder | normal
 *   unit_price e installation_price van por unidad y sin IVA, como en la cotización.
 *   auto_suspended_at: la suspendió el sistema por falta de pago. Solo esas se reactivan
 *                      solas; una suspensión hecha a mano no la quita un pago.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('companies', function (Blueprint $table) {
            $table->string('stripe_customer_id')->nullable()->index();
            $table->string('stripe_subscription_id')->nullable()->index();
            $table->string('stripe_subscription_item_id')->nullable();
            $table->string('billing_status', 20)->default('none');
            $table->string('billing_plan', 20)->nullable();
            $table->unsignedSmallInteger('billed_units')->nullable();
            $table->decimal('unit_price', 10, 2)->nullable();
            $table->decimal('installation_price', 10, 2)->nullable();
            $table->boolean('cancel_at_period_end')->default(false);
            $table->timestamp('current_period_end')->nullable();
            $table->timestamp('billing_started_at')->nullable();
            $table->timestamp('auto_suspended_at')->nullable();
            $table->string('checkout_session_id')->nullable();
            $table->text('checkout_url')->nullable();
            $table->timestamp('checkout_expires_at')->nullable();
        });

        // Cada cobro que Stripe intentó: pagado o fallido. Una fila por factura de Stripe.
        Schema::create('company_payments', function (Blueprint $table) {
            $table->id();
            $table->foreignId('company_id')->constrained()->cascadeOnDelete();
            $table->string('stripe_invoice_id')->unique();
            $table->string('status', 20);                 // paid | failed
            $table->decimal('amount', 10, 2);             // con IVA, en pesos
            $table->string('currency', 3)->default('mxn');
            $table->string('description')->nullable();    // Pago inicial | Mensualidad | ...
            $table->text('invoice_url')->nullable();      // recibo de Stripe
            $table->string('failure_message')->nullable();
            $table->timestamp('occurred_at')->nullable(); // cuándo se pagó o falló
            $table->timestamps();
            $table->index(['company_id', 'occurred_at']);
        });

        // Avisos de Stripe ya procesados. Stripe puede mandar el mismo aviso más de una vez.
        Schema::create('stripe_webhook_events', function (Blueprint $table) {
            $table->string('id')->primary();
            $table->string('type');
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('stripe_webhook_events');
        Schema::dropIfExists('company_payments');

        Schema::table('companies', function (Blueprint $table) {
            $table->dropIndex(['stripe_customer_id']);
            $table->dropIndex(['stripe_subscription_id']);
            $table->dropColumn([
                'stripe_customer_id', 'stripe_subscription_id', 'stripe_subscription_item_id',
                'billing_status', 'billing_plan', 'billed_units', 'unit_price', 'installation_price',
                'cancel_at_period_end', 'current_period_end', 'billing_started_at', 'auto_suspended_at',
                'checkout_session_id', 'checkout_url', 'checkout_expires_at',
            ]);
        });
    }
};
