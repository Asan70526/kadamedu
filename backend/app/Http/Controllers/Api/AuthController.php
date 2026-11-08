<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\RefreshToken;
use App\Models\User;
use App\Support\JwtToken;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;

class AuthController extends Controller
{
    public function login(Request $request)
    {
        $data = $request->validate([
            'email' => ['required', 'email'],
            'password' => ['required', 'string'],
        ]);

        $user = User::query()->where('email', $data['email'])->first();
        if (! $user || ! $user->is_active || ! Hash::check($data['password'], $user->password_hash)) {
            return response()->json(['message' => 'Неверный email или пароль'], 401);
        }

        $user->forceFill(['last_login_at' => now()])->save();

        return $this->tokenResponse($user, $request);
    }

    public function me(Request $request)
    {
        return $this->presentUser($request->user());
    }

    public function refresh(Request $request)
    {
        $data = $request->validate([
            'refreshToken' => ['nullable', 'string'],
        ]);
        $raw = $data['refreshToken'] ?? $request->cookie('kad_refresh');
        if (! is_string($raw) || $raw === '') {
            return response()->json(['message' => 'Unauthorized'], 401);
        }

        $record = RefreshToken::query()
            ->where('token_hash', hash('sha256', $raw))
            ->whereNull('revoked_at')
            ->where('expires_at', '>', now())
            ->first();

        if (! $record) {
            return response()->json(['message' => 'Unauthorized'], 401);
        }

        $record->forceFill(['revoked_at' => now()])->save();

        return $this->tokenResponse($record->user, $request);
    }

    public function logout(Request $request)
    {
        $raw = $request->input('refreshToken') ?? $request->cookie('kad_refresh');
        if (is_string($raw) && $raw !== '') {
            RefreshToken::query()
                ->where('token_hash', hash('sha256', $raw))
                ->update(['revoked_at' => now()]);
        }

        return response()->json(['ok' => true]);
    }

    private function tokenResponse(User $user, Request $request)
    {
        $refresh = Str::random(64);
        RefreshToken::query()->create([
            'id' => (string) Str::uuid(),
            'user_id' => $user->id,
            'token_hash' => hash('sha256', $refresh),
            'expires_at' => now()->addDays((int) config('kadamedu.jwt_refresh_ttl_days', 30)),
            'user_agent' => substr((string) $request->userAgent(), 0, 500),
            'ip' => $request->ip(),
        ]);

        return response()->json([
            'accessToken' => JwtToken::issueAccess($user),
            'refreshToken' => $refresh,
            'expiresIn' => JwtToken::ttlSeconds((string) config('kadamedu.jwt_access_ttl', '15m')),
            'user' => $this->presentUser($user),
        ]);
    }

    private function presentUser(User $user): array
    {
        return [
            'id' => $user->id,
            'email' => $user->email,
            'name' => $user->name,
            'role' => $user->role,
            'branchId' => $user->branch_id,
            'avatarUrl' => $user->avatar_url,
            'isActive' => $user->is_active,
        ];
    }
}
