<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Módulo de Combustible, fase 1: la bitácora de cargas.
 *
 * Cada carga de gasolina o diésel que manda el cliente (litros, monto, hora del ticket).
 * Al guardarla se pega la posición del GPS más cercana a la hora del ticket, para después
 * poder decir si la unidad de verdad estaba cargando (detenida) y dónde.
 *
 * Con las cargas de tanque lleno se arman los tramos "lleno a lleno": los litros de una carga
 * son lo que la unidad gastó desde el llenado anterior. Contra eso se compara lo que hizo el
 * GPS en ese tramo (km por tipo de camino y tiempo en ralentí) y cada unidad aprende su consumo.
 *
 * Igual que Operación, es un módulo por empresa: todas empiezan sin él.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('companies', function (Blueprint $table) {
            $table->boolean('fuel_module')->default(false)->after('operation_module');
        });

        // Datos de la unidad que necesita el módulo
        Schema::table('vehicles', function (Blueprint $table) {
            $table->string('fuel_type', 20)->nullable()->after('color'); // gasoline o diesel
            $table->decimal('fuel_tank_liters', 6, 1)->nullable()->after('fuel_type');
        });

        Schema::create('fuel_loads', function (Blueprint $table) {
            $table->id();
            $table->foreignId('vehicle_id')->constrained()->cascadeOnDelete();
            $table->timestamp('loaded_at'); // hora del ticket, en UTC

            $table->decimal('liters', 7, 2);
            $table->decimal('amount', 10, 2)->nullable(); // pesos, con IVA, como viene en el ticket
            $table->boolean('full_tank')->default(true); // ¿llenaron el tanque? Solo esas cierran un tramo
            $table->unsignedInteger('odometer_km')->nullable(); // del tablero, si lo mandan
            $table->string('station', 120)->nullable();
            $table->string('notes', 1000)->nullable();
            $table->string('photo_path')->nullable(); // foto del ticket (disco privado)

            // Posición del GPS más cercana a la hora del ticket
            $table->decimal('gps_latitude', 10, 7)->nullable();
            $table->decimal('gps_longitude', 10, 7)->nullable();
            $table->timestamp('gps_time')->nullable();
            $table->decimal('gps_speed', 6, 1)->nullable(); // km/h; cargando debería ser 0

            $table->foreignId('user_id')->nullable()->constrained()->nullOnDelete(); // quién la capturó
            $table->timestamps();

            $table->index(['vehicle_id', 'loaded_at']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('fuel_loads');

        Schema::table('vehicles', function (Blueprint $table) {
            $table->dropColumn(['fuel_type', 'fuel_tank_liters']);
        });

        Schema::table('companies', function (Blueprint $table) {
            $table->dropColumn('fuel_module');
        });
    }
};
