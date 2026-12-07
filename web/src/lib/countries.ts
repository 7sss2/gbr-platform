import { loc } from './i18n';
import { supabase } from './supabase';

export interface Option { value: string; label: string }

export async function loadCountries(): Promise<Option[]> {
  const { data, error } = await supabase.from('countries').select('code, name');
  if (error) throw error;
  return (data ?? []).map((c) => ({ value: c.code, label: loc(c.name, c.code) })).sort((a, b) => a.label.localeCompare(b.label));
}
