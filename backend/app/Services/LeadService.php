<?php

namespace App\Services;

use App\Models\Activity;
use App\Models\Child;
use App\Models\Client;
use App\Models\Lead;
use App\Models\LeadStageHistory;
use App\Models\User;
use App\Support\Permissions;
use App\Support\Phone;
use Illuminate\Contracts\Pagination\LengthAwarePaginator;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Symfony\Component\HttpKernel\Exception\AccessDeniedHttpException;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

class LeadService
{
    public const STATUSES = [
        'NEW',
        'FIRST_CONTACT',
        'CONSULTATION',
        'TRIAL_BOOKED',
        'TRIAL_COMPLETED',
        'AWAITING_PAYMENT',
        'ENROLLED',
        'REJECTED',
    ];

    public function list(User $user, array $query): LengthAwarePaginator
    {
        $page = max(1, (int) ($query['page'] ?? 1));
        $pageSize = min(100, max(1, (int) ($query['pageSize'] ?? 25)));

        $builder = Lead::query()
            ->with($this->listRelations())
            ->tap(fn (Builder $q) => $this->applyScope($q, $user))
            ->when($query['status'] ?? null, fn (Builder $q, $status) => $q->where('status', $status))
            ->when($query['source'] ?? null, fn (Builder $q, $source) => $q->where('source', $source))
            ->when($query['branchId'] ?? null, fn (Builder $q, $id) => $q->where('branch_id', $id))
            ->when($query['managerId'] ?? null, fn (Builder $q, $id) => $q->where('manager_id', $id))
            ->when($query['search'] ?? null, function (Builder $q, string $search) {
                $q->where(function (Builder $inner) use ($search) {
                    $inner->where('parent_name', 'like', "%{$search}%")
                        ->orWhere('child_name', 'like', "%{$search}%")
                        ->orWhere('phone', 'like', "%{$search}%");
                    if (ctype_digit($search)) {
                        $inner->orWhere('number', (int) $search);
                    }
                });
            })
            ->orderByDesc('created_at');

        return $builder->paginate($pageSize, ['*'], 'page', $page);
    }

    public function board(User $user): array
    {
        $leads = Lead::query()
            ->with($this->listRelations())
            ->tap(fn (Builder $q) => $this->applyScope($q, $user))
            ->orderBy('kanban_position')
            ->orderByDesc('created_at')
            ->limit(1200)
            ->get();

        $counts = Lead::query()
            ->tap(fn (Builder $q) => $this->applyScope($q, $user))
            ->selectRaw('status, COUNT(*) as aggregate')
            ->groupBy('status')
            ->pluck('aggregate', 'status');

        return [
            'columns' => collect(self::STATUSES)->map(fn (string $status) => [
                'status' => $status,
                'count' => (int) ($counts[$status] ?? 0),
                'items' => $leads->where('status', $status)->values()->map(fn (Lead $lead) => $this->present($lead)),
            ])->all(),
            'total' => (int) $counts->sum(),
        ];
    }

    public function get(User $user, string $id): array
    {
        $lead = Lead::query()
            ->with(array_merge($this->listRelations(), [
                'history' => fn ($q) => $q->orderByDesc('created_at')->with('changedBy:id,name'),
                'activities' => fn ($q) => $q->orderByDesc('created_at')->limit(50)->with('actor:id,name'),
                'client.children:id,client_id,name,age,birth_date',
            ]))
            ->find($id);

        if (! $lead) {
            throw new NotFoundHttpException('Заявка не найдена');
        }
        $this->assertAccess($user, $lead);

        return $this->present($lead, detailed: true);
    }

    public function createInternal(User $user, array $input): array
    {
        $phoneNormalized = Phone::normalize($input['phone']);
        $managerId = $input['managerId'] ?? ($user->role === 'MANAGER' ? $user->id : $this->pickManager($input['branchId']));

        $lead = DB::transaction(function () use ($input, $phoneNormalized, $managerId, $user) {
            $client = Client::query()->where('phone_normalized', $phoneNormalized)->first();
            if (! $client) {
                $client = Client::query()->create([
                    'id' => (string) Str::uuid(),
                    'parent_name' => $input['parentName'],
                    'phone' => $input['phone'],
                    'phone_normalized' => $phoneNormalized,
                    'language' => 'RU',
                    'source' => $input['source'] ?? 'MANUAL',
                    'branch_id' => $input['branchId'],
                    'manager_id' => $managerId,
                    'notes' => '',
                    'last_contact_at' => now(),
                ]);
            }

            $child = Child::query()
                ->where('client_id', $client->id)
                ->whereRaw('LOWER(name) = ?', [mb_strtolower($input['childName'])])
                ->first();

            if (! $child) {
                $child = Child::query()->create([
                    'id' => (string) Str::uuid(),
                    'client_id' => $client->id,
                    'name' => $input['childName'],
                    'age' => $input['childAge'],
                    'notes' => '',
                ]);
            }

            $lead = Lead::query()->create([
                'id' => (string) Str::uuid(),
                'client_id' => $client->id,
                'child_id' => $child->id,
                'branch_id' => $input['branchId'],
                'course_id' => $input['courseId'],
                'manager_id' => $managerId,
                'parent_name' => $input['parentName'],
                'phone' => $input['phone'],
                'child_name' => $input['childName'],
                'child_age' => $input['childAge'],
                'comment' => $input['comment'] ?? '',
                'source' => $input['source'] ?? 'MANUAL',
                'status' => 'NEW',
                'kanban_position' => (float) now()->getTimestampMs(),
            ]);

            LeadStageHistory::query()->create([
                'id' => (string) Str::uuid(),
                'lead_id' => $lead->id,
                'from_status' => null,
                'to_status' => 'NEW',
                'changed_by_id' => $user->id,
                'note' => 'Создано вручную',
                'created_at' => now(),
            ]);

            return $lead;
        });

        return $this->get($user, $lead->id);
    }

    public function updateStatus(User $user, string $id, string $status, ?string $note = null, ?string $lostReason = null): array
    {
        $lead = Lead::query()->find($id);
        if (! $lead) {
            throw new NotFoundHttpException('Заявка не найдена');
        }
        $this->assertAccess($user, $lead);

        $from = $lead->status;
        $lead->status = $status;
        if ($status === 'REJECTED') {
            $lead->lost_reason = $lostReason;
            $lead->closed_at = now();
        }
        if (in_array($status, ['ENROLLED', 'REJECTED'], true)) {
            $lead->closed_at = $lead->closed_at ?? now();
        }
        $lead->save();

        LeadStageHistory::query()->create([
            'id' => (string) Str::uuid(),
            'lead_id' => $lead->id,
            'from_status' => $from,
            'to_status' => $status,
            'changed_by_id' => $user->id,
            'note' => $note ?? '',
            'created_at' => now(),
        ]);

        return $this->get($user, $lead->id);
    }

    public function move(User $user, string $id, string $status, float $position): array
    {
        $lead = Lead::query()->find($id);
        if (! $lead) {
            throw new NotFoundHttpException('Заявка не найдена');
        }
        $this->assertAccess($user, $lead);

        $from = $lead->status;
        $lead->status = $status;
        $lead->kanban_position = $position;
        $lead->save();

        if ($from !== $status) {
            LeadStageHistory::query()->create([
                'id' => (string) Str::uuid(),
                'lead_id' => $lead->id,
                'from_status' => $from,
                'to_status' => $status,
                'changed_by_id' => $user->id,
                'note' => 'Перемещение на канбане',
                'created_at' => now(),
            ]);
        }

        return $this->present($lead->fresh($this->listRelations()));
    }

    public function assign(User $user, string $id, ?string $managerId): array
    {
        $lead = Lead::query()->find($id);
        if (! $lead) {
            throw new NotFoundHttpException('Заявка не найдена');
        }
        $this->assertAccess($user, $lead);

        $lead->manager_id = $managerId;
        $lead->save();

        return $this->get($user, $lead->id);
    }

    public function comment(User $user, string $id, string $text): array
    {
        $lead = Lead::query()->find($id);
        if (! $lead) {
            throw new NotFoundHttpException('Заявка не найдена');
        }
        $this->assertAccess($user, $lead);

        Activity::query()->create([
            'id' => (string) Str::uuid(),
            'type' => 'LEAD_COMMENT',
            'entity' => 'Lead',
            'entity_id' => $lead->id,
            'actor_id' => $user->id,
            'lead_id' => $lead->id,
            'client_id' => $lead->client_id,
            'message' => $text,
            'created_at' => now(),
        ]);

        return $this->get($user, $lead->id);
    }

    public function remove(User $user, string $id): array
    {
        $lead = Lead::query()->find($id);
        if (! $lead) {
            throw new NotFoundHttpException('Заявка не найдена');
        }
        $this->assertAccess($user, $lead);
        $lead->delete();

        return ['ok' => true];
    }

    public function presentPaginated(LengthAwarePaginator $paginator): array
    {
        return [
            'items' => collect($paginator->items())->map(fn (Lead $lead) => $this->present($lead))->values(),
            'total' => $paginator->total(),
            'page' => $paginator->currentPage(),
            'pageSize' => $paginator->perPage(),
            'pageCount' => $paginator->lastPage(),
        ];
    }

    private function present(Lead $lead, bool $detailed = false): array
    {
        $courseTitle = $lead->course?->translations->firstWhere('locale', 'ru')?->title
            ?? $lead->course?->translations->first()?->title;
        $branchName = $lead->branch?->translations->firstWhere('locale', 'ru')?->name
            ?? $lead->branch?->translations->first()?->name;

        $payload = [
            'id' => $lead->id,
            'number' => $lead->number,
            'parentName' => $lead->parent_name,
            'phone' => $lead->phone,
            'childName' => $lead->child_name,
            'childAge' => $lead->child_age,
            'comment' => $lead->comment,
            'source' => $lead->source,
            'status' => $lead->status,
            'kanbanPosition' => $lead->kanban_position,
            'lostReason' => $lead->lost_reason,
            'branchId' => $lead->branch_id,
            'courseId' => $lead->course_id,
            'managerId' => $lead->manager_id,
            'createdAt' => optional($lead->created_at)?->toIso8601String(),
            'updatedAt' => optional($lead->updated_at)?->toIso8601String(),
            'client' => $lead->client ? [
                'id' => $lead->client->id,
                'parentName' => $lead->client->parent_name,
                'phone' => $lead->client->phone,
                'language' => $lead->client->language,
                'tags' => $lead->client->tags ?? [],
            ] : null,
            'child' => $lead->child ? [
                'id' => $lead->child->id,
                'name' => $lead->child->name,
                'age' => $lead->child->age,
            ] : null,
            'branch' => $lead->branch ? ['id' => $lead->branch->id, 'name' => $branchName] : null,
            'course' => $lead->course ? [
                'id' => $lead->course->id,
                'title' => $courseTitle,
                'slug' => $lead->course->slug,
            ] : null,
            'manager' => $lead->manager ? [
                'id' => $lead->manager->id,
                'name' => $lead->manager->name,
                'avatarUrl' => $lead->manager->avatar_url,
            ] : null,
        ];

        if ($detailed) {
            $payload['history'] = $lead->history->map(fn (LeadStageHistory $row) => [
                'id' => $row->id,
                'fromStatus' => $row->from_status,
                'toStatus' => $row->to_status,
                'note' => $row->note,
                'createdAt' => optional($row->created_at)?->toIso8601String(),
                'changedBy' => $row->changedBy ? ['id' => $row->changedBy->id, 'name' => $row->changedBy->name] : null,
            ])->values();
            $payload['activities'] = $lead->activities->map(fn (Activity $row) => [
                'id' => $row->id,
                'type' => $row->type,
                'message' => $row->message,
                'createdAt' => optional($row->created_at)?->toIso8601String(),
                'actor' => $row->actor ? ['id' => $row->actor->id, 'name' => $row->actor->name] : null,
            ])->values();
        }

        return $payload;
    }

    private function listRelations(): array
    {
        return [
            'client:id,parent_name,phone,language,tags',
            'child:id,name,age',
            'branch.translations',
            'course.translations',
            'manager:id,name,avatar_url',
        ];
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

    private function assertAccess(User $user, Lead $lead): void
    {
        if (Permissions::canViewAll((string) $user->role)) {
            return;
        }
        if ($lead->manager_id !== null && $lead->manager_id !== $user->id) {
            throw new AccessDeniedHttpException('Нет доступа к этой заявке');
        }
    }

    private function pickManager(?string $branchId): ?string
    {
        $managers = User::query()
            ->where('role', 'MANAGER')
            ->where('is_active', true)
            ->where(function (Builder $q) use ($branchId) {
                $q->whereNull('branch_id');
                if ($branchId) {
                    $q->orWhere('branch_id', $branchId);
                }
            })
            ->pluck('id');

        if ($managers->isEmpty()) {
            return null;
        }

        $loads = Lead::query()
            ->whereIn('manager_id', $managers)
            ->whereNotIn('status', ['ENROLLED', 'REJECTED'])
            ->selectRaw('manager_id, COUNT(*) as aggregate')
            ->groupBy('manager_id')
            ->pluck('aggregate', 'manager_id');

        $best = null;
        $bestLoad = PHP_INT_MAX;
        foreach ($managers as $id) {
            $load = (int) ($loads[$id] ?? 0);
            if ($load < $bestLoad) {
                $bestLoad = $load;
                $best = $id;
            }
        }

        return $best;
    }
}
