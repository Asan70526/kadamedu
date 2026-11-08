<?php

namespace App\Http\Middleware;

use App\Support\Permissions;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

class EnsurePermission
{
    public function handle(Request $request, Closure $next, string $permission): Response
    {
        $user = $request->user();
        if (! $user || ! Permissions::can((string) $user->role, $permission)) {
            return response()->json(['message' => 'Недостаточно прав'], 403);
        }

        return $next($request);
    }
}
