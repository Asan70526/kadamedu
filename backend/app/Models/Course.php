<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

class Course extends Model
{
    public $incrementing = false;

    protected $keyType = 'string';

    protected $guarded = [];

    public function translations(): HasMany
    {
        return $this->hasMany(CourseTranslation::class);
    }

    public function programs(): HasMany
    {
        return $this->hasMany(Program::class);
    }
}
