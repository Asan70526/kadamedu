<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use Illuminate\Support\Facades\DB;
use Throwable;

class HealthController extends Controller
{
    public function __invoke()
    {
        $database = 'down';
        try {
            DB::select('select 1');
            $database = 'up';
        } catch (Throwable) {
            $database = 'down';
        }

        return [
            'status' => $database === 'up' ? 'ok' : 'degraded',
            'database' => $database,
            'uptime' => (int) (microtime(true) - LARAVEL_START),
            'timestamp' => now()->toIso8601String(),
        ];
    }
}
