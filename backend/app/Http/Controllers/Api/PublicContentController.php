<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Branch;
use App\Models\Course;
use App\Models\Faq;
use App\Models\SiteSetting;
use Illuminate\Http\Request;

class PublicContentController extends Controller
{
    public function site(Request $request)
    {
        $locale = $this->locale($request);

        $settings = SiteSetting::query()->with('translations')->find('singleton');
        $settingTr = $settings?->translations->firstWhere('locale', $locale)
            ?? $settings?->translations->firstWhere('locale', 'ru');

        $courses = Course::query()
            ->with(['translations', 'programs.translations'])
            ->where('is_active', true)
            ->orderBy('sort_order')
            ->get()
            ->map(fn (Course $course) => $this->presentCourse($course, $locale));

        $branches = Branch::query()
            ->with('translations')
            ->where('is_active', true)
            ->orderBy('sort_order')
            ->get()
            ->map(function (Branch $branch) use ($locale) {
                $tr = $branch->translations->firstWhere('locale', $locale)
                    ?? $branch->translations->firstWhere('locale', 'ru');

                return [
                    'id' => $branch->id,
                    'slug' => $branch->slug,
                    'name' => $tr->name ?? $branch->slug,
                    'city' => $tr->city ?? '',
                    'address' => $tr->address ?? '',
                    'phone' => $branch->phone,
                    'email' => $branch->email,
                    'whatsapp' => $branch->whatsapp,
                    'workHours' => $tr->work_hours ?? '',
                    'mapEmbedUrl' => $branch->map_embed_url,
                    'routeUrl' => $branch->route_url,
                ];
            });

        $faq = Faq::query()
            ->with('translations')
            ->where('is_published', true)
            ->orderBy('sort_order')
            ->get()
            ->map(function (Faq $item) use ($locale) {
                $tr = $item->translations->firstWhere('locale', $locale)
                    ?? $item->translations->firstWhere('locale', 'ru');

                return [
                    'id' => $item->id,
                    'question' => $tr->question ?? '',
                    'answer' => $tr->answer ?? '',
                    'category' => $tr->category ?? '',
                ];
            });

        return [
            'settings' => [
                'orgName' => $settings->org_name ?? 'KADAMEDU',
                'tagline' => $settingTr->tagline ?? '',
                'description' => $settingTr->description ?? '',
                'phone' => $settings->phone ?? '',
                'email' => $settings->email ?? '',
                'whatsapp' => $settings->whatsapp ?? '',
                'instagram' => $settings->instagram ?? '',
                'telegram' => $settings->telegram ?? '',
                'workHours' => $settingTr->work_hours ?? '',
            ],
            'courses' => $courses,
            'branches' => $branches,
            'faq' => $faq,
            'teachers' => [],
            'testimonials' => [],
        ];
    }

    public function course(Request $request, string $slug)
    {
        $locale = $this->locale($request);
        $course = Course::query()
            ->with(['translations', 'programs.translations'])
            ->where('slug', $slug)
            ->where('is_active', true)
            ->firstOrFail();

        return $this->presentCourse($course, $locale);
    }

    private function presentCourse(Course $course, string $locale): array
    {
        $tr = $course->translations->firstWhere('locale', $locale)
            ?? $course->translations->firstWhere('locale', 'ru');

        return [
            'id' => $course->id,
            'slug' => $course->slug,
            'title' => $tr->title ?? $course->slug,
            'shortDescription' => $tr->short_description ?? '',
            'description' => $tr->description ?? '',
            'ageFrom' => $course->age_from,
            'ageTo' => $course->age_to,
            'icon' => $course->icon,
            'coverImage' => $course->cover_image,
            'programs' => $course->programs->map(function ($program) use ($locale) {
                $ptr = $program->translations->firstWhere('locale', $locale)
                    ?? $program->translations->firstWhere('locale', 'ru');

                return [
                    'id' => $program->id,
                    'slug' => $program->slug,
                    'title' => $ptr->title ?? $program->slug,
                    'description' => $ptr->description ?? '',
                    'format' => $ptr->format ?? '',
                    'priceNote' => $ptr->price_note ?? '',
                    'durationMonths' => $program->duration_months,
                    'lessonsPerWeek' => $program->lessons_per_week,
                ];
            })->values(),
        ];
    }

    private function locale(Request $request): string
    {
        $locale = strtolower((string) $request->query('locale', 'ru'));

        return in_array($locale, ['ru', 'kk', 'en'], true) ? $locale : 'ru';
    }
}
