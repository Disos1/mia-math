import { supabase, SUPABASE_CONFIGURED } from './supabase';

/** One module and whether this account may open it (public.my_products()). */
export interface ProductAccess {
  id:        string;                       // 'math', 'exam:<id>', 'reading'
  kind:      'app' | 'exam' | 'reading';
  title:     string;
  isFree:    boolean;
  hasAccess: boolean;
}

interface Row { id: string; kind: ProductAccess['kind']; title: string; is_free: boolean; has_access: boolean }

/** The visible modules with this account's access, or null when unknown (offline, error, dev). */
export async function fetchMyProducts(): Promise<ProductAccess[] | null> {
  if (!SUPABASE_CONFIGURED) return null;
  const { data, error } = await supabase.rpc('my_products');
  if (error || !Array.isArray(data)) {
    if (error) console.error('[access] my_products:', error.message);
    return null;
  }
  return (data as Row[]).map(r => ({
    id: r.id, kind: r.kind, title: r.title, isFree: r.is_free, hasAccess: r.has_access,
  }));
}

/**
 * Fail open: only an explicit "no access" from the server locks a module.
 * Being offline, an error, or a module missing from the list never locks a
 * child out of practice that already lives on the device.
 */
export function isLocked(products: ProductAccess[] | null, id: string): boolean {
  if (!products) return false;
  const p = products.find(x => x.id === id);
  return p !== undefined && !p.hasAccess;
}
