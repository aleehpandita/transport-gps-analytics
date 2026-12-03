<?php

namespace App\Services;

use App\Models\Company;
use App\Models\User;
use App\Models\Vehicle;
use Illuminate\Support\Carbon;

/**
 * Altas de usuarios y resúmenes de unidades para administrar empresas. Lo usan el panel
 * de EkMira (todas las empresas) y el dueño de cada empresa (solo la suya).
 */
class AccountService
{
    // Estacionado, el FMC920 se duerme y no reporta en toda la noche: hasta un día sin
    // reportar es normal. Más que eso ya es un equipo que hay que revisar.
    public const NO_SIGNAL_HOURS = 24;

    // Reglas de la contraseña que escribe quien da de alta o cambia la contraseña
    public const PASSWORD_RULES = ['required', 'string', 'min:8', 'max:100'];

    /**
     * Da de alta un usuario con la contraseña que escribió quien lo da de alta. En la base
     * queda cifrada.
     */
    public function createUser(?Company $company, string $name, string $email, string $role, string $password): User
    {
        return User::create([
            'company_id' => $company?->id,
            'name' => $name,
            'email' => strtolower(trim($email)),
            'password' => $password,
            'role' => $role,
        ]);
    }

    /**
     * Cambia la contraseña de un usuario por la que escribió el admin o el dueño.
     */
    public function setPassword(User $user, string $password): void
    {
        $user->update(['password' => $password]);
    }

    public function userRow(User $user): array
    {
        return [
            'id' => $user->id,
            'name' => $user->name,
            'email' => $user->email,
            'role' => $user->role,
            'company_id' => $user->company_id,
            'created_at' => $user->created_at?->toIso8601String(),
        ];
    }

    /**
     * Una unidad con su último reporte, para ver de un vistazo qué equipos no están mandando.
     */
    public function vehicleRow(Vehicle $vehicle): array
    {
        $last = $vehicle->latestPosition?->device_time;
        $hours = $last ? Carbon::parse($last)->diffInMinutes(now()) / 60 : null;

        return [
            'id' => $vehicle->id,
            'company_id' => $vehicle->company_id,
            'name' => $vehicle->name,
            'plate' => $vehicle->plate,
            'imei' => $vehicle->imei,
            'make' => $vehicle->make,
            'model' => $vehicle->model,
            'icon' => $vehicle->icon ?? Vehicle::ICON_VAN,
            'color' => $vehicle->color,
            'fuel_type' => $vehicle->fuel_type,
            'fuel_tank_liters' => $vehicle->fuel_tank_liters !== null ? (float) $vehicle->fuel_tank_liters : null,
            'active' => (bool) $vehicle->active,
            'traccar_device_id' => $vehicle->traccar_device_id,
            'last_report_at' => $last ? Carbon::parse($last)->toIso8601String() : null,
            // never: nunca ha reportado; ok: reportó en el último día; no_signal: más de un día
            'signal' => $last === null ? 'never' : ($hours > self::NO_SIGNAL_HOURS ? 'no_signal' : 'ok'),
        ];
    }
}
