<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        $schema = database_path('../../sql/schema.sql');
        if (! is_file($schema)) {
            $schema = base_path('../sql/schema.sql');
        }
        if (! is_file($schema)) {
            throw new RuntimeException('sql/schema.sql not found. Import it via phpMyAdmin or place it next to the backend folder.');
        }

        $sql = file_get_contents($schema);
        if ($sql === false) {
            throw new RuntimeException('Unable to read sql/schema.sql');
        }

        foreach (array_filter(array_map('trim', explode(';', $sql))) as $statement) {
            if ($statement === '' || str_starts_with($statement, '--')) {
                continue;
            }
            DB::unprepared($statement);
        }
    }

    public function down(): void
    {
        // Domain schema is owned by sql/schema.sql and is not reversed automatically.
    }
};
