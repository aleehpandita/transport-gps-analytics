<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Services\Billing\BillingService;
use Illuminate\Database\QueryException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

/**
 * POST /api/stripe/webhook: los avisos de Stripe (pagos, cobros fallidos, cancelaciones).
 *
 * Es público, así que primero se revisa la firma (encabezado Stripe-Signature) con el
 * secreto del webhook: sin firma válida no se hace nada. Stripe puede mandar el mismo
 * aviso más de una vez; cada uno se procesa una sola vez (tabla stripe_webhook_events).
 */
class StripeWebhookController extends Controller
{
    // Stripe firma con la hora; un aviso de hace más de 5 minutos se rechaza
    protected const TOLERANCE_SECONDS = 300;

    public function __construct(protected BillingService $billing)
    {
    }

    public function handle(Request $request): JsonResponse
    {
        $secret = (string) config('services.stripe.webhook_secret');
        if ($secret === '') {
            Log::error('Cobros: llegó un aviso de Stripe y falta STRIPE_WEBHOOK_SECRET en el .env.');

            return response()->json(['message' => 'Webhook sin configurar.'], 500);
        }

        $payload = $request->getContent();
        if (!$this->validSignature($payload, (string) $request->header('Stripe-Signature'), $secret)) {
            return response()->json(['message' => 'Firma inválida.'], 400);
        }

        $event = json_decode($payload, true);
        if (!is_array($event) || empty($event['id']) || empty($event['type'])) {
            return response()->json(['message' => 'Aviso inválido.'], 400);
        }

        try {
            DB::transaction(function () use ($event) {
                // Si ya existe, este insert truena y no se vuelve a procesar
                DB::table('stripe_webhook_events')->insert([
                    'id' => $event['id'],
                    'type' => $event['type'],
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);

                $this->billing->handleEvent($event);
            });
        } catch (QueryException $e) {
            if (DB::table('stripe_webhook_events')->where('id', $event['id'])->exists()) {
                return response()->json(['message' => 'Ya se había procesado.']);
            }
            throw $e;
        }

        return response()->json(['message' => 'ok']);
    }

    /**
     * Encabezado "t=1733600000,v1=abc…,v1=def…": la firma es HMAC-SHA256 de "t.payload"
     * con el secreto. Puede traer varias v1 (cuando se rota el secreto); basta una.
     */
    protected function validSignature(string $payload, string $header, string $secret): bool
    {
        $timestamp = null;
        $signatures = [];

        foreach (explode(',', $header) as $part) {
            [$key, $value] = array_pad(explode('=', trim($part), 2), 2, null);
            if ($key === 't') {
                $timestamp = $value;
            } elseif ($key === 'v1' && $value) {
                $signatures[] = $value;
            }
        }

        if (!$timestamp || !ctype_digit($timestamp) || $signatures === []) {
            return false;
        }

        if (abs(time() - (int) $timestamp) > self::TOLERANCE_SECONDS) {
            return false;
        }

        $expected = hash_hmac('sha256', "{$timestamp}.{$payload}", $secret);

        foreach ($signatures as $signature) {
            if (hash_equals($expected, $signature)) {
                return true;
            }
        }

        return false;
    }
}
