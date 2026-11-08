<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Child;
use App\Models\Client;
use App\Models\Lead;
use App\Models\User;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class PublicLeadController extends Controller
{
    public function store(Request $request)
    {
        if (filled($request->input('website'))) {
            return response()->json(['ok' => true], 201);
        }

        $data = $request->validate([
            'parentName' => ['required', 'string', 'min:2', 'max:120'],
            'phone' => ['required', 'string', 'min:10', 'max:25'],
            'childName' => ['required', 'string', 'min:2', 'max:120'],
            'childAge' => ['required', 'integer', 'min:3', 'max:18'],
            'courseId' => ['required', 'uuid'],
            'branchId' => ['required', 'uuid'],
            'comment' => ['nullable', 'string', 'max:1500'],
            'locale' => ['nullable', 'in:ru,kk,en'],
            'consent' => ['accepted'],
        ]);

        $phoneNormalized = preg_replace('/\D+/', '', $data['phone']) ?? '';
        $language = strtoupper($data['locale'] ?? 'ru');
        if (! in_array($language, ['RU', 'KK', 'EN'], true)) {
            $language = 'RU';
        }

        $lead = DB::transaction(function () use ($data, $phoneNormalized, $language, $request) {
            $managerId = User::query()->where('role', 'MANAGER')->where('is_active', true)->value('id');

            $client = Client::query()->where('phone_normalized', $phoneNormalized)->first();
            if (! $client) {
                $client = Client::query()->create([
                    'id' => (string) Str::uuid(),
                    'parent_name' => $data['parentName'],
                    'phone' => $data['phone'],
                    'phone_normalized' => $phoneNormalized,
                    'language' => $language,
                    'source' => 'SITE',
                    'branch_id' => $data['branchId'],
                    'manager_id' => $managerId,
                    'notes' => '',
                    'consent_at' => now(),
                ]);
            }

            $child = Child::query()->create([
                'id' => (string) Str::uuid(),
                'client_id' => $client->id,
                'name' => $data['childName'],
                'age' => $data['childAge'],
                'notes' => '',
            ]);

            return Lead::query()->create([
                'id' => (string) Str::uuid(),
                'client_id' => $client->id,
                'child_id' => $child->id,
                'branch_id' => $data['branchId'],
                'course_id' => $data['courseId'],
                'manager_id' => $managerId,
                'parent_name' => $data['parentName'],
                'phone' => $data['phone'],
                'child_name' => $data['childName'],
                'child_age' => $data['childAge'],
                'comment' => $data['comment'] ?? '',
                'source' => 'SITE',
                'status' => 'NEW',
            ]);
        });

        return response()->json([
            'id' => $lead->id,
            'status' => $lead->status,
        ], 201);
    }
}
