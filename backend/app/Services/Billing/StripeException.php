<?php

namespace App\Services\Billing;

use RuntimeException;

/**
 * Stripe no hizo lo que se le pidió (o falta configurarlo). El mensaje se muestra en el
 * panel tal cual, así que va en palabras que el admin entienda.
 */
class StripeException extends RuntimeException
{
}
