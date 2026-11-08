<?php

namespace App\Support;

class Phone
{
    public static function normalize(string $phone): string
    {
        $digits = preg_replace('/\D+/', '', $phone) ?? '';
        if (str_starts_with($digits, '8') && strlen($digits) === 11) {
            return '7'.substr($digits, 1);
        }

        return $digits;
    }
}
