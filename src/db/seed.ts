/**
 * Idempotent seed script for tag_table.
 * Run with: npx tsx src/db/seed.ts
 *
 * Uses ON CONFLICT DO NOTHING on slug to be idempotent.
 */
import 'dotenv/config';
import bcrypt from 'bcrypt';
import { eq } from 'drizzle-orm';
import { db } from './db';
import { tag_table, user_table } from './schema';

const SEED_TAGS = [
    { name: 'Design', slug: 'design' },
    { name: 'UI/UX', slug: 'ui-ux' },
    { name: 'Development', slug: 'development' },
    { name: 'Technology', slug: 'technology' },
    { name: 'Startup', slug: 'startup' },
    { name: 'Digital Product', slug: 'digital-product' },
];

/**
 * Admin hanya dibuat bila ADMIN_EMAIL dan ADMIN_PASSWORD diset, agar tidak
 * ada kredensial bawaan yang tidak aman di repository.
 */
async function seedAdmin() {
    const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
    const password = process.env.ADMIN_PASSWORD;

    if (!email || !password) {
        console.log('ADMIN_EMAIL/ADMIN_PASSWORD kosong; seed admin dilewati.');
        return;
    }

    const [existing] = await db
        .select({ id: user_table.id, role: user_table.role })
        .from(user_table)
        .where(eq(user_table.email, email))
        .limit(1);

    if (existing) {
        if (existing.role !== 'ADMIN') {
            await db.update(user_table)
                .set({ role: 'ADMIN', status: 'ACTIVE', email_verified_at: new Date() })
                .where(eq(user_table.id, existing.id));
            console.log(`Akun ${email} dinaikkan menjadi ADMIN.`);
        } else {
            console.log(`Admin ${email} sudah ada.`);
        }
        return;
    }

    await db.insert(user_table).values({
        full_name: process.env.ADMIN_NAME?.trim() || 'Administrator',
        email,
        password: await bcrypt.hash(password, 10),
        university: 'SOS',
        major: 'Administration',
        role: 'ADMIN',
        status: 'ACTIVE',
        email_verified_at: new Date(),
    });

    console.log(`Admin ${email} berhasil dibuat.`);
}

async function seed() {
    console.log('Seeding tags...');

    for (const tag of SEED_TAGS) {
        await db
            .insert(tag_table)
            .values(tag)
            .onConflictDoNothing({ target: tag_table.slug });
    }

    const all = await db.select().from(tag_table);
    console.log(`Tags in database: ${all.length}`);
    for (const t of all) {
        console.log(`  [${t.id}] ${t.name} (${t.slug})`);
    }

    await seedAdmin();

    console.log('Seed complete.');
    process.exit(0);
}

seed().catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
});

