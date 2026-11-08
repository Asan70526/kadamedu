<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

class Faq extends Model
{
    public $incrementing = false;

    protected $keyType = 'string';

    protected $table = 'faqs';

    protected $guarded = [];

    public function translations(): HasMany
    {
        return $this->hasMany(FaqTranslation::class);
    }
}
