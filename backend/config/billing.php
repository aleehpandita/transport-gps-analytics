<?php

/*
|--------------------------------------------------------------------------
| Cobros de EkMira
|--------------------------------------------------------------------------
|
| Precios de lista de la BASE, por unidad y sin IVA. Al generar el link de alta de un
| cliente se toman de aquí, y el admin los puede cambiar para un trato especial.
| Stripe cobra con IVA: los montos que se le mandan ya lo llevan.
|
*/

$appUrl = rtrim((string) env('APP_URL', 'http://localhost'), '/');

return [

    'currency' => 'mxn',

    'iva' => 0.16,

    'plans' => [
        'founder' => [
            'label' => 'BASE fundador',
            'unit_price' => 320,
            'installation_price' => 700,
        ],
        'normal' => [
            'label' => 'BASE',
            'unit_price' => 350,
            'installation_price' => 1000,
        ],
    ],

    // Cómo se ve cada concepto en la página de pago y en los recibos de Stripe
    'product_names' => [
        'subscription' => 'EkMira BASE · mensualidad por unidad',
        'installation' => 'Instalación del equipo GPS',
    ],

    // A dónde regresa el cliente después de pagar o si se sale de la página de pago.
    // Son páginas estáticas del panel (frontend/public).
    'success_url' => env('BILLING_SUCCESS_URL', $appUrl.'/pago-listo.html'),
    'cancel_url' => env('BILLING_CANCEL_URL', $appUrl.'/pago-pendiente.html'),

    // Al salir del portal de Stripe (cambiar tarjeta, ver recibos) regresa a Mi empresa
    'portal_return_url' => env('BILLING_PORTAL_RETURN_URL', $appUrl.'/#/usuarios'),

];
