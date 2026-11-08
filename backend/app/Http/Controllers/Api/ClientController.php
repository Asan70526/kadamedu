<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Services\ClientService;
use Illuminate\Http\Request;

class ClientController extends Controller
{
    public function __construct(private readonly ClientService $clients) {}

    public function index(Request $request)
    {
        return $this->clients->list($request->user(), $request->query());
    }

    public function show(Request $request, string $id)
    {
        return $this->clients->get($request->user(), $id);
    }

    public function update(Request $request, string $id)
    {
        $data = $request->validate([
            'parentName' => ['sometimes', 'string', 'min:2', 'max:120'],
            'email' => ['nullable', 'email', 'max:190'],
            'language' => ['sometimes', 'in:RU,KK,EN'],
            'notes' => ['sometimes', 'string', 'max:5000'],
            'tags' => ['sometimes', 'array'],
            'branchId' => ['nullable', 'uuid'],
            'managerId' => ['nullable', 'uuid'],
        ]);

        return $this->clients->update($request->user(), $id, $data);
    }

    public function storeChild(Request $request, string $id)
    {
        $data = $request->validate([
            'name' => ['required', 'string', 'min:2', 'max:120'],
            'age' => ['nullable', 'integer', 'min:1', 'max:18'],
            'birthDate' => ['nullable', 'date'],
            'notes' => ['nullable', 'string', 'max:2000'],
        ]);

        return response()->json($this->clients->addChild($request->user(), $id, $data), 201);
    }

    public function updateChild(Request $request, string $id, string $childId)
    {
        $data = $request->validate([
            'name' => ['sometimes', 'string', 'min:2', 'max:120'],
            'age' => ['nullable', 'integer', 'min:1', 'max:18'],
            'birthDate' => ['nullable', 'date'],
            'notes' => ['nullable', 'string', 'max:2000'],
        ]);

        return $this->clients->updateChild($request->user(), $id, $childId, $data);
    }

    public function destroyChild(Request $request, string $id, string $childId)
    {
        return $this->clients->deleteChild($request->user(), $id, $childId);
    }
}
