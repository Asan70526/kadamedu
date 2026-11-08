<?php

namespace App\Support;

class Permissions
{
    public const ALL = [
        'dashboard:view',
        'conversations:read',
        'conversations:write',
        'conversations:assign',
        'conversations:close',
        'messages:send',
        'messages:note',
        'leads:read',
        'leads:write',
        'leads:assign',
        'leads:delete',
        'clients:read',
        'clients:write',
        'students:read',
        'students:write',
        'schedule:read',
        'schedule:write',
        'branches:read',
        'branches:write',
        'content:read',
        'content:write',
        'managers:read',
        'managers:write',
        'ai:read',
        'ai:write',
        'automation:read',
        'automation:write',
        'analytics:view',
        'audit:read',
        'settings:read',
        'settings:write',
        'integrations:manage',
        'uploads:write',
    ];

    private const MANAGER = [
        'dashboard:view',
        'conversations:read',
        'conversations:write',
        'conversations:assign',
        'conversations:close',
        'messages:send',
        'messages:note',
        'leads:read',
        'leads:write',
        'clients:read',
        'clients:write',
        'students:read',
        'students:write',
        'schedule:read',
        'schedule:write',
        'branches:read',
        'content:read',
        'ai:read',
        'automation:read',
        'uploads:write',
    ];

    private const SUPERVISOR = [
        'dashboard:view',
        'conversations:read',
        'leads:read',
        'clients:read',
        'students:read',
        'schedule:read',
        'branches:read',
        'content:read',
        'managers:read',
        'ai:read',
        'automation:read',
        'analytics:view',
        'audit:read',
        'settings:read',
    ];

    public static function can(string $role, string $permission): bool
    {
        $map = [
            'ADMIN' => self::ALL,
            'MANAGER' => self::MANAGER,
            'SUPERVISOR' => self::SUPERVISOR,
        ];

        return in_array($permission, $map[$role] ?? [], true);
    }

    public static function canViewAll(string $role): bool
    {
        return $role === 'ADMIN' || $role === 'SUPERVISOR';
    }
}
