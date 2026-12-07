<?php

namespace App\Services\Billing;

use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\PendingRequest;
use Illuminate\Support\Facades\Http;

/**
 * Llamadas a la API de Stripe con el cliente Http de Laravel, sin el SDK: solo usamos
 * clientes, la página de pago (Checkout), el portal del cliente y suscripciones.
 *
 * Stripe recibe los parámetros como formulario (line_items[0][price_data][currency]=mxn).
 * Laravel ya arma los arreglos anidados así; los booleanos se mandan como "true"/"false",
 * que es lo que Stripe entiende.
 */
class StripeClient
{
    protected const BASE_URL = 'https://api.stripe.com/v1';

    public function isConfigured(): bool
    {
        return filled(config('services.stripe.secret'));
    }

    public function createCustomer(array $params): array
    {
        return $this->post('/customers', $params);
    }

    public function updateCustomer(string $customerId, array $params): array
    {
        return $this->post("/customers/{$customerId}", $params);
    }

    public function createCheckoutSession(array $params): array
    {
        return $this->post('/checkout/sessions', $params);
    }

    public function expireCheckoutSession(string $sessionId): array
    {
        return $this->post("/checkout/sessions/{$sessionId}/expire");
    }

    public function createPortalSession(array $params): array
    {
        return $this->post('/billing_portal/sessions', $params);
    }

    public function retrieveSubscription(string $subscriptionId): array
    {
        return $this->get("/subscriptions/{$subscriptionId}");
    }

    public function updateSubscription(string $subscriptionId, array $params): array
    {
        return $this->post("/subscriptions/{$subscriptionId}", $params);
    }

    public function updateSubscriptionItem(string $itemId, array $params): array
    {
        return $this->post("/subscription_items/{$itemId}", $params);
    }

    protected function get(string $path, array $query = []): array
    {
        return $this->send(fn (PendingRequest $http) => $http->get(self::BASE_URL.$path, $query));
    }

    protected function post(string $path, array $params = []): array
    {
        return $this->send(fn (PendingRequest $http) => $http->asForm()->post(self::BASE_URL.$path, $this->normalize($params)));
    }

    protected function send(callable $call): array
    {
        if (!$this->isConfigured()) {
            throw new StripeException('Falta configurar Stripe: agrega STRIPE_SECRET en el .env del servidor.');
        }

        $http = Http::withToken((string) config('services.stripe.secret'))
            ->acceptJson()
            ->timeout(20)
            ->retry(2, 500, fn ($e) => $e instanceof ConnectionException, throw: false);

        try {
            $response = $call($http);
        } catch (ConnectionException) {
            throw new StripeException('No se pudo conectar con Stripe. Intenta de nuevo en un momento.');
        }

        if ($response->failed()) {
            $message = $response->json('error.message') ?? "Stripe respondió {$response->status()}.";
            throw new StripeException($message, $response->status());
        }

        return $response->json() ?? [];
    }

    /**
     * true/false como texto y sin valores nulos (Stripe no acepta "campo vacío" en la mayoría).
     */
    protected function normalize(array $params): array
    {
        $out = [];
        foreach ($params as $key => $value) {
            if ($value === null) {
                continue;
            }
            $out[$key] = match (true) {
                is_array($value) => $this->normalize($value),
                is_bool($value) => $value ? 'true' : 'false',
                default => $value,
            };
        }

        return $out;
    }
}
