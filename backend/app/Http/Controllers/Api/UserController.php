<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Services\UserService;
use Illuminate\Http\Request;

class UserController extends Controller
{
    public function __construct(private readonly UserService $users) {}

    public function index(Request $request)
    {
        return $this->users->list($request->query());
    }

    public function managers()
    {
        return $this->users->managers();
    }

    public function store(Request $request)
    {
        $data = $request->validate([
            'email' => ['required', 'email', 'max:190'],
            'name' => ['required', 'string', 'min:2', 'max:120'],
            'password' => ['required', 'string', 'min:10', 'max:200'],
            'role' => ['required', 'in:ADMIN,MANAGER,SUPERVISOR'],
            'phone' => ['nullable', 'string', 'max:25'],
            'branchId' => ['nullable', 'uuid'],
        ]);

        return response()->json($this->users->create($data), 201);
    }

    public function update(Request $request, string $id)
    {
        $data = $request->validate([
            'name' => ['sometimes', 'string', 'min:2', 'max:120'],
            'phone' => ['nullable', 'string', 'max:25'],
            'role' => ['sometimes', 'in:ADMIN,MANAGER,SUPERVISOR'],
            'branchId' => ['nullable', 'uuid'],
            'isActive' => ['sometimes', 'boolean'],
            'avatarUrl' => ['nullable', 'string', 'max:500'],
        ]);

        return $this->users->update($id, $data);
    }

    public function resetPassword(Request $request, string $id)
    {
        $data = $request->validate([
            'newPassword' => ['required', 'string', 'min:10', 'max:200'],
        ]);

        return $this->users->resetPassword($id, $data['newPassword']);
    }
}
