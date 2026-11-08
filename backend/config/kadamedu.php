<?php

return [
    'jwt_access_secret' => env('JWT_ACCESS_SECRET', env('APP_KEY')),
    'jwt_access_ttl' => env('JWT_ACCESS_TTL', '15m'),
    'jwt_refresh_ttl_days' => (int) env('JWT_REFRESH_TTL_DAYS', 30),
    'cors_origins' => array_values(array_filter(array_map(
        'trim',
        explode(',', (string) env('CORS_ORIGINS', 'http://localhost:3000,http://localhost:3001')),
    ))),
    'wazzup_api_key' => env('WAZZUP_API_KEY'),
    'wazzup_webhook_secret' => env('WAZZUP_WEBHOOK_SECRET'),
    'ai_api_key' => env('AI_API_KEY'),
    'ai_base_url' => env('AI_BASE_URL'),
    'ai_model' => env('AI_MODEL'),
];
