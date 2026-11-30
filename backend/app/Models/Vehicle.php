<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\HasOne;

class Vehicle extends Model
{
    protected $fillable = [
        'company_id',
        'name',
        'plate',
        'imei',
        'traccar_device_id',
        'make',
        'model',
        'icon',
        'color',
        'fuel_type',
        'fuel_tank_liters',
        'active',
    ];

    // Cómo se dibuja en el mapa (vista desde arriba). Lo elige el cliente.
    public const ICON_VAN = 'van';
    public const ICON_SEDAN = 'sedan';
    public const ICONS = [self::ICON_VAN, self::ICON_SEDAN];

    // Color en formato #rrggbb
    public const COLOR_RULE = 'regex:/^#[0-9a-fA-F]{6}$/';

    // Combustible de la unidad (módulo de Combustible)
    public const FUEL_GASOLINE = 'gasoline';
    public const FUEL_DIESEL = 'diesel';
    public const FUEL_TYPES = [self::FUEL_GASOLINE, self::FUEL_DIESEL];

    protected $casts = [
        'active' => 'boolean',
        'fuel_tank_liters' => 'decimal:1',
    ];

    // Placas siempre en mayúsculas y sin espacios a los lados; vacías = null
    public function setPlateAttribute(?string $value): void
    {
        $value = $value === null ? '' : strtoupper(trim($value));
        $this->attributes['plate'] = $value === '' ? null : $value;
    }

    public function company(): BelongsTo
    {
        return $this->belongsTo(Company::class);
    }

    public function positions(): HasMany
    {
        return $this->hasMany(Position::class);
    }

    /**
     * Última posición conocida del vehículo, según la hora del dispositivo.
     * Se resuelve con una sola subconsulta aunque se cargue para toda la flota.
     */
    public function latestPosition(): HasOne
    {
        return $this->hasOne(Position::class)->latestOfMany('device_time');
    }

    public function fuelLoads(): HasMany
    {
        return $this->hasMany(FuelLoad::class);
    }

    public function trips(): HasMany
    {
        return $this->hasMany(Trip::class);
    }
}