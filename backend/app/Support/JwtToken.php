<?php

namespace App\Support;

use App\Models\User;
use Firebase\JWT\JWT;
use Firebase\JWT\Key;
use UnexpectedValueException;

class JwtToken
{
    public static function issueAccess(User $user): string
    {
        $ttl = self::ttlSeconds((string) config('kadamedu.jwt_access_ttl', '15m'));
        $now = time();

        return JWT::encode([
            'iss' => config('app.url'),
            'sub' => $user->id,
            'email' => $user->email,
            'role' => $user->role,
            'iat' => $now,
            'exp' => $now + $ttl,
        ], self::secret(), 'HS256');
    }

    public static function decode(string $token): object
    {
        return JWT::decode($token, new Key(self::secret(), 'HS256'));
    }

    public static function ttlSeconds(string $raw): int
    {
        if (preg_match('/^(\d+)([smhd])?$/', $raw, $match) !== 1) {
            return 900;
        }

        $amount = (int) $match[1];
        $unit = $match[2] ?? 's';

        return $amount * match ($unit) {
            'm' => 60,
            'h' => 3600,
            'd' => 86400,
            default => 1,
        };
    }

    private static function secret(): string
    {
        $secret = (string) config('kadamedu.jwt_access_secret');
        if ($secret === '') {
            throw new UnexpectedValueException('JWT_ACCESS_SECRET is not configured');
        }

        return $secret;
    }
}
