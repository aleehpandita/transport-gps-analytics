<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Una carga de combustible (el ticket de la gasolinera).
 *
 * Las de tanque lleno cierran un tramo: sus litros son lo que la unidad gastó desde el
 * llenado anterior. La posición del GPS más cercana a la hora del ticket se guarda al capturarla.
 */
class FuelLoad extends Model
{
    // Si el GPS más cercano está a más de esto de la hora del ticket, no se pega posición
    public const GPS_MAX_GAP_MINUTES = 15;

    protected $fillable = [
        'vehicle_id',
        'loaded_at',
        'liters',
        'amount',
        'full_tank',
        'odometer_km',
        'station',
        'notes',
        'photo_path',
        'gps_latitude',
        'gps_longitude',
        'gps_time',
        'gps_speed',
        'user_id',
    ];

    protected $casts = [
        'loaded_at' => 'datetime',
        'gps_time' => 'datetime',
        'liters' => 'decimal:2',
        'amount' => 'decimal:2',
        'gps_latitude' => 'decimal:7',
        'gps_longitude' => 'decimal:7',
        'gps_speed' => 'decimal:1',
        'full_tank' => 'boolean', // null = no se sabe si llenaron el tanque
        'odometer_km' => 'integer',
    ];

    public function vehicle(): BelongsTo
    {
        return $this->belongsTo(Vehicle::class);
    }

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    /**
     * Pega la posición del GPS más cercana a la hora del ticket (antes o después), si hay
     * una a menos de GPS_MAX_GAP_MINUTES. Si no, deja los campos vacíos.
     */
    public function attachNearestPosition(): void
    {
        $at = $this->loaded_at;
        $window = [
            $at->copy()->subMinutes(self::GPS_MAX_GAP_MINUTES),
            $at->copy()->addMinutes(self::GPS_MAX_GAP_MINUTES),
        ];

        $before = Position::where('vehicle_id', $this->vehicle_id)
            ->whereBetween('device_time', [$window[0], $at])
            ->orderByDesc('device_time')
            ->first();

        $after = Position::where('vehicle_id', $this->vehicle_id)
            ->whereBetween('device_time', [$at, $window[1]])
            ->orderBy('device_time')
            ->first();

        $nearest = collect([$before, $after])
            ->filter()
            ->sortBy(fn (Position $p) => abs($p->device_time->diffInSeconds($at)))
            ->first();

        $this->gps_latitude = $nearest?->latitude;
        $this->gps_longitude = $nearest?->longitude;
        $this->gps_time = $nearest?->device_time;
        $this->gps_speed = $nearest?->speed;
    }

    /** Precio por litro del ticket, si trae monto. */
    public function pricePerLiter(): ?float
    {
        if ($this->amount === null || (float) $this->liters <= 0) {
            return null;
        }

        return round((float) $this->amount / (float) $this->liters, 2);
    }
}
