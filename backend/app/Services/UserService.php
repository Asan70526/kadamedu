<?php

namespace App\Services;

use App\Models\User;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

class UserService
{
    public function list(array $query): array
    {
        $page = max(1, (int) ($query['page'] ?? 1));
        $pageSize = min(100, max(1, (int) ($query['pageSize'] ?? 25)));

        $paginator = User::query()
            ->with('branch.translations')
            ->when($query['role'] ?? null, fn ($q, $role) => $q->where('role', $role))
            ->when(array_key_exists('isActive', $query) && $query['isActive'] !== null, function ($q) use ($query) {
                $q->where('is_active', filter_var($query['isActive'], FILTER_VALIDATE_BOOLEAN));
            })
            ->when($query['search'] ?? null, function ($q, string $search) {
                $q->where(function ($inner) use ($search) {
                    $inner->where('name', 'like', "%{$search}%")
                        ->orWhere('email', 'like', "%{$search}%")
                        ->orWhere('phone', 'like', "%{$search}%");
                });
            })
            ->orderBy('role')
            ->orderBy('name')
            ->paginate($pageSize, ['*'], 'page', $page);

        return [
            'items' => collect($paginator->items())->map(fn (User $user) => $this->present($user))->values(),
            'total' => $paginator->total(),
            'page' => $paginator->currentPage(),
            'pageSize' => $paginator->perPage(),
            'pageCount' => $paginator->lastPage(),
        ];
    }

    public function managers(): array
    {
        return User::query()
            ->where('role', 'MANAGER')
            ->where('is_active', true)
            ->orderBy('name')
            ->get(['id', 'name', 'email', 'branch_id', 'avatar_url'])
            ->map(fn (User $user) => [
                'id' => $user->id,
                'name' => $user->name,
                'email' => $user->email,
                'branchId' => $user->branch_id,
                'avatarUrl' => $user->avatar_url,
            ])
            ->values()
            ->all();
    }

    public function create(array $input): array
    {
        if (User::query()->where('email', $input['email'])->exists()) {
            throw new BadRequestHttpException('Пользователь с таким email уже существует');
        }

        $user = User::query()->create([
            'id' => (string) Str::uuid(),
            'email' => strtolower($input['email']),
            'password_hash' => Hash::make($input['password']),
            'name' => $input['name'],
            'phone' => $input['phone'] ?? null,
            'role' => $input['role'],
            'branch_id' => $input['branchId'] ?? null,
            'is_active' => true,
        ]);

        return $this->present($user->load('branch.translations'));
    }

    public function update(string $id, array $input): array
    {
        $user = User::query()->find($id);
        if (! $user) {
            throw new NotFoundHttpException('Пользователь не найден');
        }

        $user->fill([
            'name' => $input['name'] ?? $user->name,
            'phone' => array_key_exists('phone', $input) ? $input['phone'] : $user->phone,
            'role' => $input['role'] ?? $user->role,
            'branch_id' => array_key_exists('branchId', $input) ? $input['branchId'] : $user->branch_id,
            'is_active' => array_key_exists('isActive', $input) ? (bool) $input['isActive'] : $user->is_active,
            'avatar_url' => array_key_exists('avatarUrl', $input) ? $input['avatarUrl'] : $user->avatar_url,
        ])->save();

        return $this->present($user->fresh('branch.translations'));
    }

    public function resetPassword(string $id, string $password): array
    {
        $user = User::query()->find($id);
        if (! $user) {
            throw new NotFoundHttpException('Пользователь не найден');
        }
        $user->password_hash = Hash::make($password);
        $user->save();

        return ['ok' => true];
    }

    private function present(User $user): array
    {
        $branchName = $user->branch?->translations->firstWhere('locale', 'ru')?->name
            ?? $user->branch?->translations->first()?->name;

        return [
            'id' => $user->id,
            'email' => $user->email,
            'name' => $user->name,
            'phone' => $user->phone,
            'role' => $user->role,
            'branchId' => $user->branch_id,
            'avatarUrl' => $user->avatar_url,
            'isActive' => (bool) $user->is_active,
            'lastLoginAt' => optional($user->last_login_at)?->toIso8601String(),
            'createdAt' => optional($user->created_at)?->toIso8601String(),
            'branch' => $user->branch ? ['id' => $user->branch->id, 'name' => $branchName] : null,
        ];
    }
}
