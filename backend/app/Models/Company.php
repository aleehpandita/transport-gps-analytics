<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * Un cliente de EkMira. Sus unidades y sus usuarios cuelgan de aquí.
 */
class Company extends Model
{
    public const STATUS_ACTIVE = 'active';
    public const STATUS_SUSPENDED = 'suspended';
    public const STATUSES = [self::STATUS_ACTIVE, self::STATUS_SUSPENDED];

    // Estado del cobro con Stripe (ver la migración add_billing_to_companies)
    public const BILLING_NONE = 'none';
    public const BILLING_PENDING = 'pending';
    public const BILLING_ACTIVE = 'active';
    public const BILLING_PAST_DUE = 'past_due';
    public const BILLING_UNPAID = 'unpaid';
    public const BILLING_CANCELED = 'canceled';

    protected $fillable = [
        'name',
        'legal_name',
        'rfc',
        'contact_name',
        'contact_email',
        'contact_phone',
        'plan',
        'monthly_price',
        'operation_module',
        'fuel_module',
        'status',
        'notes',
        // Cobro con Stripe: lo llenan BillingService y los avisos de Stripe, no el formulario
        'stripe_customer_id',
        'stripe_subscription_id',
        'stripe_subscription_item_id',
        'billing_status',
        'billing_plan',
        'billed_units',
        'unit_price',
        'installation_price',
        'cancel_at_period_end',
        'current_period_end',
        'billing_started_at',
        'auto_suspended_at',
        'checkout_session_id',
        'checkout_url',
        'checkout_expires_at',
    ];

    protected $casts = [
        'monthly_price' => 'decimal:2',
        'operation_module' => 'boolean',
        'fuel_module' => 'boolean',
        'unit_price' => 'decimal:2',
        'installation_price' => 'decimal:2',
        'billed_units' => 'integer',
        'cancel_at_period_end' => 'boolean',
        'current_period_end' => 'datetime',
        'billing_started_at' => 'datetime',
        'auto_suspended_at' => 'datetime',
        'checkout_expires_at' => 'datetime',
    ];

    public function vehicles(): HasMany
    {
        return $this->hasMany(Vehicle::class);
    }

    public function payments(): HasMany
    {
        return $this->hasMany(CompanyPayment::class);
    }

    /**
     * Tiene una suscripción viva en Stripe: cobrando al corriente o reintentando un cobro.
     * Con una así no se genera otro link de alta, para no cobrarle doble.
     */
    public function hasLiveSubscription(): bool
    {
        return $this->stripe_subscription_id !== null
            && in_array($this->billing_status, [self::BILLING_ACTIVE, self::BILLING_PAST_DUE], true);
    }

    public function users(): HasMany
    {
        return $this->hasMany(User::class);
    }

    public function isActive(): bool
    {
        return $this->status === self::STATUS_ACTIVE;
    }

    /**
     * Contrató el módulo de Operación (servicios detectados, no-shows, predicciones de
     * llegada). Sin él, la empresa solo tiene la BASE.
     */
    public function hasOperationModule(): bool
    {
        return (bool) $this->operation_module;
    }

    /**
     * Contrató el módulo de Combustible (bitácora de cargas, rendimiento real y consumo
     * estimado por unidad). Sin él, la empresa no ve la pestaña Combustible.
     */
    public function hasFuelModule(): bool
    {
        return (bool) $this->fuel_module;
    }
}
