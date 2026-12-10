<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\FuelLoad;
use App\Models\Vehicle;
use Carbon\CarbonImmutable;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Storage;
use Symfony\Component\HttpFoundation\StreamedResponse;

/**
 * Bitácora de cargas de combustible (módulo de Combustible, fase 1).
 *
 *   GET    /api/fuel-loads?vehicle_id=2&from=2026-12-01&to=2026-12-31   (días de Cancún)
 *   POST   /api/fuel-loads            {vehicle_id, loaded_at, liters, amount, full_tank, ...} + photo
 *   POST   /api/fuel-loads/{id}       lo mismo, para editar (POST y no PATCH: así puede llevar foto)
 *   DELETE /api/fuel-loads/{id}
 *   GET    /api/fuel-loads/{id}/photo
 *
 * loaded_at es la hora del ticket. Si viene sin zona ("2026-12-02T14:05", como la manda un
 * input datetime-local), se toma como hora de Cancún. Al guardar se pega la posición del GPS
 * más cercana a esa hora.
 *
 * Solo para empresas con el módulo. Leer lo puede cualquiera de la empresa; capturar, editar
 * y borrar, quien no es de solo consulta.
 */
class FuelLoadController extends Controller
{
    protected const TIMEZONE = 'America/Cancun';

    // Por encima de esto, a la hora del ticket la unidad iba en movimiento: no estaba cargando
    protected const MOVING_KMH = 5;

    // Margen sobre la capacidad del tanque (la boca del tanque y la manguera también llevan)
    protected const CAPACITY_TOLERANCE = 1.05;

    public function index(Request $request): JsonResponse
    {
        $this->ensureModule($request);

        $validated = $request->validate([
            'vehicle_id' => ['nullable', 'integer'],
            'from' => ['nullable', 'date_format:Y-m-d'],
            'to' => ['nullable', 'date_format:Y-m-d', 'after_or_equal:from'],
        ]);

        $to = isset($validated['to'])
            ? CarbonImmutable::createFromFormat('Y-m-d', $validated['to'], self::TIMEZONE)->endOfDay()
            : CarbonImmutable::now(self::TIMEZONE)->endOfDay();
        $from = isset($validated['from'])
            ? CarbonImmutable::createFromFormat('Y-m-d', $validated['from'], self::TIMEZONE)->startOfDay()
            : $to->subDays(30)->startOfDay();

        $vehicleIds = $request->user()->visibleVehicles()
            ->when(isset($validated['vehicle_id']), fn ($q) => $q->whereKey($validated['vehicle_id']))
            ->pluck('id');

        $loads = FuelLoad::with(['vehicle', 'user'])
            ->whereIn('vehicle_id', $vehicleIds)
            ->whereBetween('loaded_at', [$from->utc(), $to->utc()])
            ->orderByDesc('loaded_at')
            ->get();

        return response()->json(['data' => $loads->map(fn (FuelLoad $load) => $this->row($load))->values()]);
    }

    public function store(Request $request): JsonResponse
    {
        $this->ensureModule($request);
        $this->ensureCanEdit($request);

        $data = $this->validated($request);
        $vehicle = $this->visibleVehicle($request, $data['vehicle_id']);

        $load = new FuelLoad($data);
        $load->vehicle_id = $vehicle->id;
        $load->user_id = $request->user()->id;
        $load->attachNearestPosition();
        $load->save();

        $this->savePhoto($request, $load);

        return response()->json(['data' => $this->row($load->fresh(['vehicle', 'user']))], 201);
    }

    public function update(Request $request, FuelLoad $fuelLoad): JsonResponse
    {
        $this->ensureModule($request);
        $this->ensureCanEdit($request);
        $this->visibleVehicle($request, $fuelLoad->vehicle_id);

        $data = $this->validated($request, partial: true);
        if (isset($data['vehicle_id'])) {
            $this->visibleVehicle($request, $data['vehicle_id']);
        }

        $fuelLoad->fill($data);

        // Si cambió la hora o la unidad, la posición del GPS se vuelve a buscar
        if ($fuelLoad->isDirty(['loaded_at', 'vehicle_id'])) {
            $fuelLoad->attachNearestPosition();
        }

        $fuelLoad->save();
        $this->savePhoto($request, $fuelLoad);

        return response()->json(['data' => $this->row($fuelLoad->fresh(['vehicle', 'user']))]);
    }

    public function destroy(Request $request, FuelLoad $fuelLoad): JsonResponse
    {
        $this->ensureModule($request);
        $this->ensureCanEdit($request);
        $this->visibleVehicle($request, $fuelLoad->vehicle_id);

        if ($fuelLoad->photo_path) {
            Storage::disk('local')->delete($fuelLoad->photo_path);
        }

        $fuelLoad->delete();

        return response()->json(['data' => null]);
    }

    public function photo(Request $request, FuelLoad $fuelLoad): StreamedResponse
    {
        $this->ensureModule($request);
        $this->visibleVehicle($request, $fuelLoad->vehicle_id);

        abort_unless($fuelLoad->photo_path && Storage::disk('local')->exists($fuelLoad->photo_path), 404);

        return Storage::disk('local')->response($fuelLoad->photo_path);
    }

    protected function validated(Request $request, bool $partial = false): array
    {
        $required = $partial ? 'sometimes' : 'required';

        $data = $request->validate([
            'vehicle_id' => [$required, 'integer'],
            'loaded_at' => [$required, 'date'],
            'liters' => [$required, 'numeric', 'min:1', 'max:2000'],
            'amount' => ['sometimes', 'nullable', 'numeric', 'min:0', 'max:200000'],
            'full_tank' => ['sometimes', 'nullable', 'boolean'], // null = no se sabe si llenaron
            'odometer_km' => ['sometimes', 'nullable', 'integer', 'min:0', 'max:3000000'],
            'station' => ['sometimes', 'nullable', 'string', 'max:120'],
            'notes' => ['sometimes', 'nullable', 'string', 'max:1000'],
            'photo' => ['sometimes', 'nullable', 'image', 'max:8192'], // 8 MB
        ]);

        if (isset($data['loaded_at'])) {
            // Con zona (Z o -05:00) se respeta; sin zona, es hora de Cancún
            $loadedAt = CarbonImmutable::parse($data['loaded_at'], self::TIMEZONE)->utc();

            if ($loadedAt->isAfter(now()->addMinutes(10))) {
                abort(422, 'La hora de la carga no puede ser en el futuro.');
            }

            $data['loaded_at'] = $loadedAt;
        }

        unset($data['photo']);

        return $data;
    }

    protected function savePhoto(Request $request, FuelLoad $load): void
    {
        if (!$request->hasFile('photo')) {
            return;
        }

        if ($load->photo_path) {
            Storage::disk('local')->delete($load->photo_path);
        }

        $load->photo_path = $request->file('photo')->store("fuel-tickets/{$load->vehicle_id}", 'local');
        $load->save();
    }

    protected function row(FuelLoad $load): array
    {
        $vehicle = $load->vehicle;
        $gapSeconds = $load->gps_time ? abs($load->gps_time->diffInSeconds($load->loaded_at)) : null;

        return [
            'id' => $load->id,
            'vehicle_id' => $load->vehicle_id,
            'vehicle' => $vehicle?->name,
            'loaded_at' => $load->loaded_at->toIso8601String(),
            'liters' => (float) $load->liters,
            'amount' => $load->amount !== null ? (float) $load->amount : null,
            'price_per_liter' => $load->pricePerLiter(),
            'full_tank' => $load->full_tank, // true, false o null (no se sabe)
            'odometer_km' => $load->odometer_km,
            'station' => $load->station,
            'notes' => $load->notes,
            'has_photo' => $load->photo_path !== null,
            'gps' => $load->gps_time ? [
                'latitude' => (float) $load->gps_latitude,
                'longitude' => (float) $load->gps_longitude,
                'time' => $load->gps_time->toIso8601String(),
                'speed' => (float) $load->gps_speed,
                'gap_seconds' => (int) round($gapSeconds),
            ] : null,
            'checks' => $this->checks($load, $vehicle),
            'by' => $load->user?->name,
            'created_at' => $load->created_at?->toIso8601String(),
        ];
    }

    /**
     * Revisiones que ya se pueden hacer con una sola carga:
     *   over_capacity: cargaron más de lo que cabe en el tanque
     *   moving: a la hora del ticket la unidad iba en movimiento (no estaba en la gasolinera)
     *   no_gps: no hay posición del GPS cerca de la hora del ticket
     */
    protected function checks(FuelLoad $load, ?Vehicle $vehicle): array
    {
        $checks = [];

        if ($vehicle?->fuel_tank_liters !== null
            && (float) $load->liters > (float) $vehicle->fuel_tank_liters * self::CAPACITY_TOLERANCE) {
            $checks[] = 'over_capacity';
        }

        if ($load->gps_time === null) {
            $checks[] = 'no_gps';
        } elseif ((float) $load->gps_speed > self::MOVING_KMH) {
            $checks[] = 'moving';
        }

        return $checks;
    }

    protected function ensureModule(Request $request): void
    {
        abort_unless($request->user()->hasFuelModule(), 403, 'Tu empresa no tiene el módulo de Combustible.');
    }

    protected function ensureCanEdit(Request $request): void
    {
        abort_unless($request->user()->canEdit(), 403, 'Tu usuario es de solo consulta.');
    }

    protected function visibleVehicle(Request $request, int $vehicleId): Vehicle
    {
        return $request->user()->visibleVehicles()->whereKey($vehicleId)->firstOrFail();
    }
}
