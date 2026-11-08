<?php

namespace Database\Seeders;

use App\Models\User;
use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;

class DatabaseSeeder extends Seeder
{
    public function run(): void
    {
        $accounts = [
            [
                'email' => env('SEED_ADMIN_EMAIL', 'admin@kadamedu.local'),
                'password' => env('SEED_ADMIN_PASSWORD', 'ChangeMe_admin_10'),
                'name' => 'Администратор',
                'role' => 'ADMIN',
            ],
            [
                'email' => env('SEED_MANAGER_EMAIL', 'manager@kadamedu.local'),
                'password' => env('SEED_MANAGER_PASSWORD', 'ChangeMe_manager_10'),
                'name' => 'Менеджер',
                'role' => 'MANAGER',
            ],
            [
                'email' => env('SEED_SUPERVISOR_EMAIL', 'supervisor@kadamedu.local'),
                'password' => env('SEED_SUPERVISOR_PASSWORD', 'ChangeMe_supervisor10'),
                'name' => 'Супервайзер',
                'role' => 'SUPERVISOR',
            ],
        ];

        foreach ($accounts as $account) {
            $user = User::query()->firstOrNew(['email' => $account['email']]);
            if (! $user->exists) {
                $user->id = (string) Str::uuid();
            }
            $user->password_hash = Hash::make($account['password']);
            $user->name = $account['name'];
            $user->role = $account['role'];
            $user->is_active = true;
            $user->save();
        }
    }
}
