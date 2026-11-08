<?php

namespace App\Http\Middleware;

use App\Models\User;
use App\Support\JwtToken;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;
use Throwable;

class AuthenticateJwt
{
    public function handle(Request $request, Closure $next): Response
    {
        $header = $request->header('Authorization', '');
        if (! str_starts_with($header, 'Bearer ')) {
            return response()->json(['message' => 'Unauthorized'], 401);
        }

        try {
            $payload = JwtToken::decode(substr($header, 7));
        } catch (Throwable) {
            return response()->json(['message' => 'Unauthorized'], 401);
        }

        $user = User::query()->find($payload->sub ?? null);
        if (! $user || ! $user->is_active) {
            return response()->json(['message' => 'Unauthorized'], 401);
        }

        $request->setUserResolver(static fn () => $user);
        auth()->setUser($user);

        return $next($request);
    }
}
