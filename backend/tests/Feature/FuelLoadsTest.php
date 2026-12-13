<?php

namespace Tests\Feature;

use App\Models\Company;
use App\Models\FuelLoad;
use App\Models\Position;
use App\Models\User;
use App\Models\Vehicle;
use Carbon\CarbonImmutable;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

/**
 * Módulo de Combustible, fase 1: bitácora de cargas con la posición del GPS a la hora del ticket.
 */
class FuelLoadsTest extends TestCase
{
    use RefreshDatabase;

    protected Company $kevs;
    protected Company $brandon;
    protected Vehicle $kevs1;
    protected Vehicle $brandon1;

    protected function setUp(): void
    {
        parent::setUp();

        // Igual que en CompaniesTest: sesión de panel para que funcione "Ver como"
        $this->withHeader('Referer', 'http://localhost');
        config(['sanctum.stateful' => ['localhost']]);

        // Reloj fijo: las cargas de los ejemplos son de principios de diciembre de 2026
        $this->travelTo(CarbonImmutable::parse('2026-12-15T18:00:00Z'));

        $this->kevs = Company::create(['name' => 'Kevs Trips', 'fuel_module' => true]);
        $this->brandon = Company::create(['name' => 'Brandon']);

        $this->kevs1 = Vehicle::create([
            'company_id' => $this->kevs->id, 'name' => 'Kevs1', 'imei' => '111111111111111',
            'traccar_device_id' => 1, 'active' => true, 'fuel_type' => 'diesel', 'fuel_tank_liters' => 70,
        ]);
        $this->brandon1 = Vehicle::create([
            'company_id' => $this->brandon->id, 'name' => 'Brandon1', 'imei' => '222222222222222',
            'traccar_device_id' => 2, 'active' => true,
        ]);
    }

    protected function user(string $role, ?Company $company = null): User
    {
        return User::factory()->create(['role' => $role, 'company_id' => $company?->id]);
    }

    protected function position(Vehicle $vehicle, string $utc, float $speed): void
    {
        Position::create([
            'vehicle_id' => $vehicle->id,
            'latitude' => 21.1619,
            'longitude' => -86.8515,
            'speed' => $speed,
            'valid' => true,
            'device_time' => CarbonImmutable::parse($utc),
        ]);
    }

    public function test_a_new_company_starts_without_the_fuel_module(): void
    {
        $this->assertFalse($this->brandon->fresh()->hasFuelModule());

        $this->actingAs($this->user(User::ROLE_OWNER, $this->brandon))
            ->getJson('/api/me')
            ->assertJsonPath('data.has_fuel', false);

        $this->actingAs($this->user(User::ROLE_OWNER, $this->brandon))
            ->getJson('/api/fuel-loads')
            ->assertForbidden();
    }

    public function test_owner_captures_a_load_and_gets_the_gps_position_of_that_moment(): void
    {
        // Ticket a las 14:05 de Cancún = 19:05 UTC. El GPS reportó a las 19:03 parada y a las 19:20 andando.
        $this->position($this->kevs1, '2026-12-02T19:03:00Z', 0);
        $this->position($this->kevs1, '2026-12-02T19:20:00Z', 48);

        $owner = $this->user(User::ROLE_OWNER, $this->kevs);

        $this->actingAs($owner)->getJson('/api/me')->assertJsonPath('data.has_fuel', true);

        $this->actingAs($owner)
            ->postJson('/api/fuel-loads', [
                'vehicle_id' => $this->kevs1->id,
                'loaded_at' => '2026-12-02T14:05',
                'liters' => 52.4,
                'amount' => 1310,
                'full_tank' => true,
                'station' => 'Pemex Av. Kabah',
            ])
            ->assertCreated()
            ->assertJsonPath('data.loaded_at', '2026-12-02T19:05:00+00:00')
            ->assertJsonPath('data.liters', 52.4)
            ->assertJsonPath('data.price_per_liter', 25)
            ->assertJsonPath('data.gps.time', '2026-12-02T19:03:00+00:00')
            ->assertJsonPath('data.gps.gap_seconds', 120)
            ->assertJsonPath('data.checks', [])
            ->assertJsonPath('data.by', $owner->name);
    }

    public function test_checks_flag_loads_that_do_not_add_up(): void
    {
        // Andando a 60 km/h a la hora del ticket
        $this->position($this->kevs1, '2026-12-03T18:00:00Z', 60);
        $owner = $this->user(User::ROLE_OWNER, $this->kevs);

        // 90 L en un tanque de 70: no caben. Y la unidad no estaba detenida.
        $this->actingAs($owner)
            ->postJson('/api/fuel-loads', [
                'vehicle_id' => $this->kevs1->id,
                'loaded_at' => '2026-12-03T18:00:00Z',
                'liters' => 90,
            ])
            ->assertCreated()
            ->assertJsonPath('data.checks', ['over_capacity', 'moving']);

        // Sin ninguna posición cerca de la hora del ticket
        $this->actingAs($owner)
            ->postJson('/api/fuel-loads', [
                'vehicle_id' => $this->kevs1->id,
                'loaded_at' => '2026-12-01T08:00',
                'liters' => 40,
            ])
            ->assertCreated()
            ->assertJsonPath('data.gps', null)
            ->assertJsonPath('data.checks', ['no_gps']);
    }

    public function test_nobody_captures_loads_on_another_company_unit(): void
    {
        $this->actingAs($this->user(User::ROLE_OWNER, $this->kevs))
            ->postJson('/api/fuel-loads', [
                'vehicle_id' => $this->brandon1->id,
                'loaded_at' => '2026-12-02T14:05',
                'liters' => 40,
            ])
            ->assertNotFound();

        $this->assertSame(0, FuelLoad::count());
    }

    public function test_a_viewer_reads_but_cannot_capture(): void
    {
        $viewer = $this->user(User::ROLE_VIEWER, $this->kevs);

        $this->actingAs($viewer)->getJson('/api/fuel-loads')->assertOk();

        $this->actingAs($viewer)
            ->postJson('/api/fuel-loads', [
                'vehicle_id' => $this->kevs1->id,
                'loaded_at' => '2026-12-02T14:05',
                'liters' => 40,
            ])
            ->assertForbidden();
    }

    public function test_a_load_cannot_be_in_the_future(): void
    {
        $this->actingAs($this->user(User::ROLE_OWNER, $this->kevs))
            ->postJson('/api/fuel-loads', [
                'vehicle_id' => $this->kevs1->id,
                'loaded_at' => now()->addDay()->toIso8601String(),
                'liters' => 40,
            ])
            ->assertStatus(422);
    }

    public function test_list_by_unit_and_days_of_cancun_newest_first(): void
    {
        $owner = $this->user(User::ROLE_OWNER, $this->kevs);

        foreach (['2026-12-01T09:00', '2026-12-04T21:30', '2026-12-10T10:00'] as $at) {
            $this->actingAs($owner)->postJson('/api/fuel-loads', [
                'vehicle_id' => $this->kevs1->id, 'loaded_at' => $at, 'liters' => 40,
            ])->assertCreated();
        }

        // El 4 a las 21:30 de Cancún ya es el 5 en UTC, pero cuenta como día 4
        $this->actingAs($owner)
            ->getJson('/api/fuel-loads?vehicle_id=' . $this->kevs1->id . '&from=2026-12-01&to=2026-12-04')
            ->assertOk()
            ->assertJsonCount(2, 'data')
            ->assertJsonPath('data.0.loaded_at', '2026-12-05T02:30:00+00:00')
            ->assertJsonPath('data.1.loaded_at', '2026-12-01T14:00:00+00:00');
    }

    public function test_edit_moves_the_gps_match_and_delete_removes_the_photo(): void
    {
        Storage::fake('local');
        $this->position($this->kevs1, '2026-12-02T19:03:00Z', 0);
        $this->position($this->kevs1, '2026-12-02T23:00:00Z', 0);
        $owner = $this->user(User::ROLE_OWNER, $this->kevs);

        $id = $this->actingAs($owner)
            ->post('/api/fuel-loads', [
                'vehicle_id' => $this->kevs1->id,
                'loaded_at' => '2026-12-02T14:05',
                'liters' => 40,
                'full_tank' => '1',
                'photo' => UploadedFile::fake()->image('ticket.jpg'),
            ], ['Accept' => 'application/json'])
            ->assertCreated()
            ->assertJsonPath('data.has_photo', true)
            ->json('data.id');

        $path = FuelLoad::find($id)->photo_path;
        Storage::disk('local')->assertExists($path);
        $this->actingAs($owner)->get("/api/fuel-loads/{$id}/photo")->assertOk();

        // Corrigen la hora: era a las 18:00, no a las 14:05
        $this->actingAs($owner)
            ->postJson("/api/fuel-loads/{$id}", ['loaded_at' => '2026-12-02T18:00'])
            ->assertOk()
            ->assertJsonPath('data.gps.time', '2026-12-02T23:00:00+00:00')
            ->assertJsonPath('data.liters', 40);

        $this->actingAs($owner)->deleteJson("/api/fuel-loads/{$id}")->assertOk();
        $this->assertNull(FuelLoad::find($id));
        Storage::disk('local')->assertMissing($path);
    }

    public function test_admin_turns_the_module_on_and_sets_the_tank_of_a_unit(): void
    {
        $admin = $this->user(User::ROLE_ADMIN);

        $this->actingAs($admin)
            ->patchJson("/api/admin/companies/{$this->brandon->id}", ['fuel_module' => true])
            ->assertOk()
            ->assertJsonPath('data.fuel_module', true);

        $this->actingAs($this->user(User::ROLE_OWNER, $this->brandon))
            ->patchJson("/api/company/vehicles/{$this->brandon1->id}", ['fuel_type' => 'gasoline', 'fuel_tank_liters' => 45])
            ->assertOk()
            ->assertJsonPath('data.fuel_type', 'gasoline')
            ->assertJsonPath('data.fuel_tank_liters', 45);
    }

    public function test_full_tank_is_unknown_unless_someone_says_so(): void
    {
        $owner = $this->user(User::ROLE_OWNER, $this->kevs);
        $base = ['vehicle_id' => $this->kevs1->id, 'loaded_at' => '2026-12-02T14:05', 'liters' => 40];

        // Sin decir nada: no se sabe (antes quedaba como lleno)
        $this->actingAs($owner)->postJson('/api/fuel-loads', $base)
            ->assertCreated()
            ->assertJsonPath('data.full_tank', null);

        $this->actingAs($owner)->postJson('/api/fuel-loads', $base + ['full_tank' => false])
            ->assertCreated()
            ->assertJsonPath('data.full_tank', false);

        // Como formulario, "no sé" llega vacío
        $id = $this->actingAs($owner)
            ->post('/api/fuel-loads', $base + ['full_tank' => '1'], ['Accept' => 'application/json'])
            ->assertCreated()
            ->assertJsonPath('data.full_tank', true)
            ->json('data.id');

        $this->actingAs($owner)
            ->post("/api/fuel-loads/{$id}", ['full_tank' => ''], ['Accept' => 'application/json'])
            ->assertOk()
            ->assertJsonPath('data.full_tank', null);
    }
}
