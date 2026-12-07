<?php

use App\Http\Controllers\Api\Admin\BillingController as AdminBillingController;
use App\Http\Controllers\Api\Admin\CompanyController as AdminCompanyController;
use App\Http\Controllers\Api\Admin\UserAdminController;
use App\Http\Controllers\Api\Admin\VehicleAdminController;
use App\Http\Controllers\Api\AlertController;
use App\Http\Controllers\Api\AlertRuleController;
use App\Http\Controllers\Api\AuthController;
use App\Http\Controllers\Api\CompanyBillingController;
use App\Http\Controllers\Api\CompanyUserController;
use App\Http\Controllers\Api\CompanyVehicleController;
use App\Http\Controllers\Api\EventController;
use App\Http\Controllers\Api\FleetReportController;
use App\Http\Controllers\Api\FuelLoadController;
use App\Http\Controllers\Api\GeofenceController;
use App\Http\Controllers\Api\LiveVehicleController;
use App\Http\Controllers\Api\OperationController;
use App\Http\Controllers\Api\PlaceController;
use App\Http\Controllers\Api\ReportController;
use App\Http\Controllers\Api\ScheduledServiceController;
use App\Http\Controllers\Api\StripeWebhookController;
use App\Http\Controllers\Api\TripController;
use App\Http\Controllers\Api\TripReviewController;
use App\Http\Controllers\Api\VehicleController;
use App\Http\Controllers\Api\ZoneController;
use Illuminate\Support\Facades\Route;

// Lo único público: iniciar sesión
Route::post('/login', [AuthController::class, 'login']);

// Avisos de Stripe (pagos, cobros fallidos, cancelaciones). Público: el controlador
// revisa la firma de Stripe antes de hacer nada.
Route::post('/stripe/webhook', [StripeWebhookController::class, 'handle']);

// Todo lo demás requiere sesión. Cada controlador filtra por las unidades del usuario.
Route::middleware('auth:sanctum')->group(function () {
    Route::get('/me', [AuthController::class, 'me']);
    Route::patch('/me/preferences', [AuthController::class, 'preferences']);
    Route::post('/logout', [AuthController::class, 'logout']);

    // Antes del grupo de /vehicles/{vehicle}: si no, "live" se tomaría como el id de una unidad
    Route::get('/vehicles/live', [LiveVehicleController::class, 'index']);

    Route::prefix('vehicles')->group(function () {
        Route::get('/', [VehicleController::class, 'index']);
        Route::get('/{vehicle}', [VehicleController::class, 'show']);
        Route::get('/{vehicle}/latest-position', [VehicleController::class, 'latestPosition']);
        Route::get('/{vehicle}/positions', [VehicleController::class, 'positions']);
        Route::get('/{vehicle}/trips', [VehicleController::class, 'trips']);
        Route::get('/{vehicle}/route', [VehicleController::class, 'route']);
    });

    Route::get('/trips', [TripController::class, 'index']);

    Route::prefix('reports')->group(function () {
        Route::get('/daily', [ReportController::class, 'daily']);
        Route::get('/trips', [ReportController::class, 'trips']);
        Route::get('/stops', [ReportController::class, 'stops']);
    });

    Route::get('/events', [EventController::class, 'index']);

    Route::get('/operations', [OperationController::class, 'index']);
    Route::post('/trip-reviews', [TripReviewController::class, 'store']);

    // Módulo de Combustible: bitácora de cargas (el controlador revisa el módulo y permisos).
    // Editar es POST y no PATCH para que pueda llevar la foto del ticket.
    Route::prefix('fuel-loads')->group(function () {
        Route::get('/', [FuelLoadController::class, 'index']);
        Route::post('/', [FuelLoadController::class, 'store']);
        Route::post('/{fuelLoad}', [FuelLoadController::class, 'update']);
        Route::delete('/{fuelLoad}', [FuelLoadController::class, 'destroy']);
        Route::get('/{fuelLoad}/photo', [FuelLoadController::class, 'photo']);
    });

    // Solo administradores (lo revisa el controlador)
    Route::post('/places', [PlaceController::class, 'store']);

    Route::get('/zones', [ZoneController::class, 'index']);

    Route::prefix('scheduled-services')->group(function () {
        Route::get('/', [ScheduledServiceController::class, 'index']);
        Route::post('/', [ScheduledServiceController::class, 'store']);
    });

    // Alertas de la empresa: bandeja, reglas, geocercas y sus reportes. Un admin primero elige un
    // cliente con "Ver como". Leer lo puede cualquiera de la empresa; cambiar, quien no
    // es de solo consulta (lo revisa cada controlador).
    Route::get('/alerts/unread-count', [AlertController::class, 'unreadCount']);
    Route::middleware('company.context')->group(function () {
        Route::get('/alerts', [AlertController::class, 'index']);
        Route::post('/alerts/read-all', [AlertController::class, 'markAllRead']);
        Route::post('/alerts/{alert}/read', [AlertController::class, 'markRead']);

        Route::get('/alert-rules', [AlertRuleController::class, 'index']);
        Route::post('/alert-rules', [AlertRuleController::class, 'store']);
        Route::patch('/alert-rules/{alertRule}', [AlertRuleController::class, 'update']);
        Route::delete('/alert-rules/{alertRule}', [AlertRuleController::class, 'destroy']);

        Route::get('/geofences', [GeofenceController::class, 'index']);
        Route::post('/geofences', [GeofenceController::class, 'store']);
        Route::patch('/geofences/{geofence}', [GeofenceController::class, 'update']);
        Route::delete('/geofences/{geofence}', [GeofenceController::class, 'destroy']);

        // Reportes de la empresa: entradas y salidas de geocercas, distancia y alertas
        Route::get('/reports/geofence-visits', [FleetReportController::class, 'geofenceVisits']);
        Route::get('/reports/distance', [FleetReportController::class, 'distance']);
        Route::get('/reports/alerts', [FleetReportController::class, 'alerts']);
    });

    // El dueño de cada empresa administra a sus usuarios
    Route::middleware('company.owner')->prefix('company')->group(function () {
        Route::get('/vehicles', [CompanyVehicleController::class, 'index']);
        Route::patch('/vehicles/{vehicle}', [CompanyVehicleController::class, 'update']);
        Route::get('/users', [CompanyUserController::class, 'index']);
        Route::post('/users', [CompanyUserController::class, 'store']);
        Route::patch('/users/{user}', [CompanyUserController::class, 'update']);
        Route::post('/users/{user}/reset-password', [CompanyUserController::class, 'resetPassword']);
        Route::delete('/users/{user}', [CompanyUserController::class, 'destroy']);

        // Mi suscripción: plan, pagos y portal de Stripe (cambiar tarjeta, recibos)
        Route::get('/billing', [CompanyBillingController::class, 'show']);
        Route::post('/billing/portal', [CompanyBillingController::class, 'portal']);
    });

    // Panel de EkMira: empresas, unidades y usuarios de todos los clientes
    Route::middleware('admin')->prefix('admin')->group(function () {
        Route::get('/companies', [AdminCompanyController::class, 'index']);
        Route::post('/companies', [AdminCompanyController::class, 'store']);
        Route::get('/companies/{company}', [AdminCompanyController::class, 'show']);
        Route::patch('/companies/{company}', [AdminCompanyController::class, 'update']);
        Route::post('/companies/{company}/vehicles', [VehicleAdminController::class, 'store']);
        Route::post('/companies/{company}/users', [UserAdminController::class, 'store']);
        Route::post('/view-as', [AdminCompanyController::class, 'viewAs']);

        // Cobros con Stripe
        Route::get('/billing', [AdminBillingController::class, 'index']);
        Route::get('/companies/{company}/billing', [AdminBillingController::class, 'show']);
        Route::post('/companies/{company}/billing/checkout', [AdminBillingController::class, 'checkout']);
        Route::post('/companies/{company}/billing/portal', [AdminBillingController::class, 'portal']);
        Route::post('/companies/{company}/billing/cancel', [AdminBillingController::class, 'cancel']);
        Route::post('/companies/{company}/billing/units', [AdminBillingController::class, 'units']);

        Route::get('/vehicles', [VehicleAdminController::class, 'index']);
        Route::patch('/vehicles/{vehicle}', [VehicleAdminController::class, 'update']);

        Route::patch('/users/{user}', [UserAdminController::class, 'update']);
        Route::post('/users/{user}/reset-password', [UserAdminController::class, 'resetPassword']);
        Route::delete('/users/{user}', [UserAdminController::class, 'destroy']);
    });
});
