<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Services\LeadService;
use Illuminate\Http\Request;

class LeadController extends Controller
{
    public function __construct(private readonly LeadService $leads) {}

    public function index(Request $request)
    {
        $paginator = $this->leads->list($request->user(), $request->query());

        return $this->leads->presentPaginated($paginator);
    }

    public function board(Request $request)
    {
        return $this->leads->board($request->user());
    }

    public function show(Request $request, string $id)
    {
        return $this->leads->get($request->user(), $id);
    }

    public function store(Request $request)
    {
        $data = $request->validate([
            'parentName' => ['required', 'string', 'min:2', 'max:120'],
            'phone' => ['required', 'string', 'min:10', 'max:25'],
            'childName' => ['required', 'string', 'min:2', 'max:120'],
            'childAge' => ['required', 'integer', 'min:3', 'max:18'],
            'courseId' => ['required', 'uuid'],
            'branchId' => ['required', 'uuid'],
            'comment' => ['nullable', 'string', 'max:1500'],
            'source' => ['nullable', 'in:SITE,WHATSAPP,INSTAGRAM,TELEGRAM,MANUAL,REFERRAL'],
            'managerId' => ['nullable', 'uuid'],
        ]);

        return response()->json($this->leads->createInternal($request->user(), $data), 201);
    }

    public function updateStatus(Request $request, string $id)
    {
        $data = $request->validate([
            'status' => ['required', 'in:'.implode(',', LeadService::STATUSES)],
            'note' => ['nullable', 'string', 'max:500'],
            'lostReason' => ['nullable', 'string', 'max:500'],
        ]);

        return $this->leads->updateStatus(
            $request->user(),
            $id,
            $data['status'],
            $data['note'] ?? null,
            $data['lostReason'] ?? null,
        );
    }

    public function move(Request $request, string $id)
    {
        $data = $request->validate([
            'status' => ['required', 'in:'.implode(',', LeadService::STATUSES)],
            'position' => ['required', 'numeric'],
        ]);

        return $this->leads->move($request->user(), $id, $data['status'], (float) $data['position']);
    }

    public function assign(Request $request, string $id)
    {
        $data = $request->validate([
            'managerId' => ['nullable', 'uuid'],
        ]);

        return $this->leads->assign($request->user(), $id, $data['managerId'] ?? null);
    }

    public function comment(Request $request, string $id)
    {
        $data = $request->validate([
            'text' => ['required', 'string', 'min:1', 'max:2000'],
        ]);

        return $this->leads->comment($request->user(), $id, $data['text']);
    }

    public function destroy(Request $request, string $id)
    {
        return $this->leads->remove($request->user(), $id);
    }
}
