import type { SupabaseClient } from '@supabase/supabase-js';
import { dbCheck } from './db';
export async function userProfile(admin: SupabaseClient, userId: string) {
  const { data, error } = await admin.from('users').select('name,position,departments!users_department_id_fkey(name)').eq('id', userId).eq('is_active', true).single();
  dbCheck(error);
  const department = data?.departments as unknown as { name: string } | null;
  return { author: data?.name ?? '', author_department: department?.name ?? '', author_position: data?.position ?? '' };
}
