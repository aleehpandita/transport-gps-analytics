<?php

namespace App\Services\Billing;

use RuntimeException;

/**
 * Lo que se pidió no se puede hacer con el estado de cobro de la empresa (por ejemplo,
 * generar otro link de alta cuando ya tiene suscripción). Se responde 422 con el mensaje.
 */
class BillingRuleException extends RuntimeException
{
}
