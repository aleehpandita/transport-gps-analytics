<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Un cobro que Stripe intentó a una empresa: pagado o fallido. Uno por factura de Stripe;
 * si una factura falla y después se paga, la misma fila pasa de failed a paid.
 */
class CompanyPayment extends Model
{
    public const STATUS_PAID = 'paid';
    public const STATUS_FAILED = 'failed';

    protected $fillable = [
        'company_id',
        'stripe_invoice_id',
        'status',
        'amount',
        'currency',
        'description',
        'invoice_url',
        'failure_message',
        'occurred_at',
    ];

    protected $casts = [
        'amount' => 'decimal:2',
        'occurred_at' => 'datetime',
    ];

    public function company(): BelongsTo
    {
        return $this->belongsTo(Company::class);
    }
}
