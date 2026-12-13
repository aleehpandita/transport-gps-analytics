<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * "¿Llenaron el tanque?" ahora tiene tres respuestas: sí (true), no (false) y no sé (null).
 *
 * En la vida real casi nadie llena el tanque en cada carga, y quien captura el ticket (por
 * ejemplo el dueño con la foto que le mandan) muchas veces no lo sabe. Antes la columna era
 * true por defecto y el formulario la traía marcada: las cargas de las que nadie sabía
 * quedaban como "tanque lleno" y eso ensucia el cálculo del consumo.
 *
 * Las cargas ya capturadas pasan a "no sé": se capturaron con la casilla marcada por defecto,
 * así que su "lleno" no es confiable. Si alguien sabe que sí fue lleno, lo corrige en el panel.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('fuel_loads', function (Blueprint $table) {
            $table->boolean('full_tank')->nullable()->default(null)->change();
        });

        DB::table('fuel_loads')->update(['full_tank' => null]);
    }

    public function down(): void
    {
        DB::table('fuel_loads')->whereNull('full_tank')->update(['full_tank' => false]);

        Schema::table('fuel_loads', function (Blueprint $table) {
            $table->boolean('full_tank')->default(true)->nullable(false)->change();
        });
    }
};
