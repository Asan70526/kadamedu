<?php

use App\Http\Controllers\Api\AuthController;
use App\Http\Controllers\Api\ClientController;
use App\Http\Controllers\Api\HealthController;
use App\Http\Controllers\Api\LeadController;
use App\Http\Controllers\Api\PublicContentController;
use App\Http\Controllers\Api\PublicLeadController;
use App\Http\Controllers\Api\UserController;
use Illuminate\Support\Facades\Route;

Route::get('health', HealthController::class);

Route::get('public/site', [PublicContentController::class, 'site']);
Route::get('public/courses/{slug}', [PublicContentController::class, 'course']);
Route::post('public/leads', [PublicLeadController::class, 'store']);

Route::post('auth/login', [AuthController::class, 'login']);
Route::post('auth/refresh', [AuthController::class, 'refresh']);
Route::post('auth/logout', [AuthController::class, 'logout']);

Route::middleware('jwt')->group(function () {
    Route::get('auth/me', [AuthController::class, 'me']);

    Route::middleware('permission:leads:read')->group(function () {
        Route::get('leads', [LeadController::class, 'index']);
        Route::get('leads/board', [LeadController::class, 'board']);
        Route::get('leads/{id}', [LeadController::class, 'show']);
    });
    Route::middleware('permission:leads:write')->group(function () {
        Route::post('leads', [LeadController::class, 'store']);
        Route::patch('leads/{id}/status', [LeadController::class, 'updateStatus']);
        Route::patch('leads/{id}/move', [LeadController::class, 'move']);
        Route::post('leads/{id}/comments', [LeadController::class, 'comment']);
    });
    Route::middleware('permission:leads:assign')->patch('leads/{id}/assign', [LeadController::class, 'assign']);
    Route::middleware('permission:leads:delete')->delete('leads/{id}', [LeadController::class, 'destroy']);

    Route::middleware('permission:clients:read')->group(function () {
        Route::get('clients', [ClientController::class, 'index']);
        Route::get('clients/{id}', [ClientController::class, 'show']);
    });
    Route::middleware('permission:clients:write')->group(function () {
        Route::patch('clients/{id}', [ClientController::class, 'update']);
        Route::post('clients/{id}/children', [ClientController::class, 'storeChild']);
        Route::patch('clients/{id}/children/{childId}', [ClientController::class, 'updateChild']);
        Route::delete('clients/{id}/children/{childId}', [ClientController::class, 'destroyChild']);
    });

    Route::middleware('permission:managers:read')->group(function () {
        Route::get('users', [UserController::class, 'index']);
        Route::get('users/managers', [UserController::class, 'managers']);
    });
    Route::middleware('permission:managers:write')->group(function () {
        Route::post('users', [UserController::class, 'store']);
        Route::patch('users/{id}', [UserController::class, 'update']);
        Route::post('users/{id}/reset-password', [UserController::class, 'resetPassword']);
    });
});
