<?php

namespace App\Services;

use App\Models\Child;
use App\Models\Client;
use App\Models\User;
use App\Support\Permissions;
use Illuminate\Contracts\Pagination\LengthAwarePaginator;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Str;
use Symfony\Component\HttpKernel\Exception\AccessDeniedHttpException;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

class ClientService
{
    public function list(User $user, array $query): array
    {
        $page = max(1, (int) ($query['page'] ?? 1));
        $pageSize = min(100, max(1, (int) ($query['pageSize'] ?? 25)));

        $paginator = Client::query()
            ->with([
                'branch.translations',
                'manager:id,name,avatar_url',
                'children:id,client_id,name,age',
                'leads' => fn ($q) => $q->orderByDesc('created_at')->limit(1),
            ])
            ->withCount(['leads', 'children'])
            ->tap(fn (Builder $q) => $this->applyScope($q, $user))
            ->when($query['branchId'] ?? null, fn (Builder $q, $id) => $q->where('branch_id', $id))
            ->when($query['managerId'] ?? null, fn (Builder $q, $id) => $q->where('manager_id', $id))
            ->when($query['search'] ?? null, function (Builder $q, string $search) {
                $q->where(function (Builder $inner) use ($search) {
                    $inner->where('parent_name', 'like', "%{$search}%")
                        ->orWhere('phone', 'like', "%{$search}%")
                        ->orWhere('phone_normalized', 'like', "%{$search}%")
                        ->orWhere('email', 'like', "%{$search}%")
                        ->orWhereHas('children', fn (Builder $c) => $c->where('name', 'like', "%{$search}%"));
                });
            })
            ->orderByDesc('created_at')
            ->paginate($pageSize, ['*'], 'page', $page);

        return [
            'items' => collect($paginator->items())->map(fn (Client $client) => $this->present($client))->values(),
            'total' => $paginator->total(),
            'page' => $paginator->currentPage(),
            'pageSize' => $paginator->perPage(),
            'pageCount' => $paginator->lastPage(),
        ];
    }

    public function get(User $user, string $id): array
    {
        $client = Client::query()
            ->with([
                'branch.translations',
                'manager:id,name,email,avatar_url',
                'children',
                'leads' => fn ($q) => $q->orderByDesc('created_at')->with(['course.translations', 'branch.translations', 'manager:id,name']),
            ])
            ->find($id);

        if (! $client) {
            throw new NotFoundHttpException('Клиент не найден');
        }
        $this->assertAccess($user, $client);

        return $this->present($client, detailed: true);
    }

    public function update(User $user, string $id, array $input): array
    {
        $client = Client::query()->find($id);
        if (! $client) {
            throw new NotFoundHttpException('Клиент не найден');
        }
        $this->assertAccess($user, $client);

        $client->fill([
            'parent_name' => $input['parentName'] ?? $client->parent_name,
            'email' => array_key_exists('email', $input) ? $input['email'] : $client->email,
            'language' => $input['language'] ?? $client->language,
            'notes' => $input['notes'] ?? $client->notes,
            'tags' => $input['tags'] ?? $client->tags,
            'branch_id' => array_key_exists('branchId', $input) ? $input['branchId'] : $client->branch_id,
            'manager_id' => array_key_exists('managerId', $input) ? $input['managerId'] : $client->manager_id,
        ])->save();

        return $this->get($user, $client->id);
    }

    public function addChild(User $user, string $clientId, array $input): array
    {
        $client = Client::query()->find($clientId);
        if (! $client) {
            throw new NotFoundHttpException('Клиент не найден');
        }
        $this->assertAccess($user, $client);

        Child::query()->create([
            'id' => (string) Str::uuid(),
            'client_id' => $client->id,
            'name' => $input['name'],
            'age' => $input['age'] ?? null,
            'birth_date' => $input['birthDate'] ?? null,
            'notes' => $input['notes'] ?? '',
        ]);

        return $this->get($user, $client->id);
    }

    public function updateChild(User $user, string $clientId, string $childId, array $input): array
    {
        $client = Client::query()->find($clientId);
        if (! $client) {
            throw new NotFoundHttpException('Клиент не найден');
        }
        $this->assertAccess($user, $client);

        $child = Child::query()->where('client_id', $clientId)->where('id', $childId)->first();
        if (! $child) {
            throw new NotFoundHttpException('Ребёнок не найден');
        }

        $child->fill([
            'name' => $input['name'] ?? $child->name,
            'age' => array_key_exists('age', $input) ? $input['age'] : $child->age,
            'birth_date' => array_key_exists('birthDate', $input) ? $input['birthDate'] : $child->birth_date,
            'notes' => $input['notes'] ?? $child->notes,
        ])->save();

        return $this->get($user, $client->id);
    }

    public function deleteChild(User $user, string $clientId, string $childId): array
    {
        $client = Client::query()->find($clientId);
        if (! $client) {
            throw new NotFoundHttpException('Клиент не найден');
        }
        $this->assertAccess($user, $client);

        Child::query()->where('client_id', $clientId)->where('id', $childId)->delete();

        return $this->get($user, $client->id);
    }

    private function present(Client $client, bool $detailed = false): array
    {
        $branchName = $client->branch?->translations->firstWhere('locale', 'ru')?->name
            ?? $client->branch?->translations->first()?->name;

        $payload = [
            'id' => $client->id,
            'parentName' => $client->parent_name,
            'phone' => $client->phone,
            'email' => $client->email,
            'language' => $client->language,
            'source' => $client->source,
            'notes' => $client->notes,
            'tags' => $client->tags ?? [],
            'branchId' => $client->branch_id,
            'managerId' => $client->manager_id,
            'createdAt' => optional($client->created_at)?->toIso8601String(),
            'branch' => $client->branch ? ['id' => $client->branch->id, 'name' => $branchName] : null,
            'manager' => $client->manager ? [
                'id' => $client->manager->id,
                'name' => $client->manager->name,
                'avatarUrl' => $client->manager->avatar_url,
            ] : null,
            'children' => $client->children->map(fn (Child $child) => [
                'id' => $child->id,
                'name' => $child->name,
                'age' => $child->age,
            ])->values(),
            '_count' => [
                'leads' => $client->leads_count ?? $client->leads->count(),
                'children' => $client->children_count ?? $client->children->count(),
            ],
        ];

        if ($detailed) {
            $payload['leads'] = $client->leads->map(fn ($lead) => [
                'id' => $lead->id,
                'number' => $lead->number,
                'status' => $lead->status,
                'createdAt' => optional($lead->created_at)?->toIso8601String(),
                'course' => $lead->course ? [
                    'id' => $lead->course->id,
                    'title' => $lead->course->translations->firstWhere('locale', 'ru')?->title
                        ?? $lead->course->translations->first()?->title,
                ] : null,
            ])->values();
        }

        return $payload;
    }

    private function applyScope(Builder $query, User $user): void
    {
        if (Permissions::canViewAll((string) $user->role)) {
            return;
        }
        $query->where(function (Builder $q) use ($user) {
            $q->where('manager_id', $user->id)->orWhereNull('manager_id');
        });
    }

    private function assertAccess(User $user, Client $client): void
    {
        if (Permissions::canViewAll((string) $user->role)) {
            return;
        }
        if ($client->manager_id !== null && $client->manager_id !== $user->id) {
            throw new AccessDeniedHttpException('Нет доступа к этому клиенту');
        }
    }
}
