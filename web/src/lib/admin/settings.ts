import { supabase } from '../supabase';
import { cleanText, toText, type I18nText } from './text';

export interface Country { code: string; name: I18nText }
export type SettingKey = 'support_email' | 'record_id_format' | 'certificate_number_format';
export interface AdminSettings { supportEmail: string; recordIdFormat: string; certificateNumberFormat: string; formatsLocked: boolean }

export async function loadAdminCountries(): Promise<Country[]> {
  const { data, error } = await supabase.from('countries').select('code, name').order('code');
  if (error) throw error;
  return (data ?? []).map((c) => ({ code: c.code, name: toText(c.name) }));
}

export async function addCountry(code: string, name: I18nText): Promise<void> {
  const { error } = await supabase.from('countries').insert({ code, name: cleanText(name) });
  if (error) throw error;
}

export async function renameCountry(code: string, name: I18nText): Promise<void> {
  const { data, error } = await supabase.from('countries').update({ name: cleanText(name) }).eq('code', code).select('code');
  if (error) throw error;
  // RLS hides rows it refuses: no error, nothing updated
  if (!data?.length) throw { message: 'FORBIDDEN' };
}

export async function loadSettings(): Promise<AdminSettings> {
  const { data, error } = await supabase.rpc('admin_settings');
  if (error) throw error;
  const s = (data ?? {}) as Record<string, unknown>;
  return {
    supportEmail: typeof s.support_email === 'string' ? s.support_email : '',
    recordIdFormat: typeof s.record_id_format === 'string' ? s.record_id_format : '',
    certificateNumberFormat: typeof s.certificate_number_format === 'string' ? s.certificate_number_format : '',
    formatsLocked: s.formats_locked === true,
  };
}

export async function updateSetting(key: SettingKey, value: string): Promise<void> {
  const { error } = await supabase.rpc('settings_update', { p_key: key, p_value: value.trim() });
  if (error) throw error;
}
