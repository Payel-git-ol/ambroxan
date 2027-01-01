import { get, update } from 'idb-keyval';
import { digest, profileKeys, seal, token, unseal } from './crypto.js';

export async function login(input, password, register) {
  const email = input.trim().toLowerCase();
  const id = await digest('ambroxan-v1/' + email);
  const saved = await get(id);
  if (register && saved) throw new Error('Профиль уже существует. Войдите в него.');
  if (!register && !saved) throw new Error('Профиль не найден в этом браузере.');
  const salt = saved?.salt ?? token();
  const keys = await profileKeys(email, password, salt);
  let catalog;
  if (register) {
    catalog = { device: token(), folders: [] };
    const encrypted = await seal(keys.catalog, id, catalog);
    await update(id, previous => {
      if (previous) throw new Error('Профиль уже существует.');
      return { salt, encrypted };
    });
  } else {
    try {
      catalog = await unseal(keys.catalog, id, saved.encrypted);
    } catch {
      throw new Error('Не удалось открыть профиль. Проверьте пароль.');
    }
  }
  return { id, email, ...keys, ...catalog };
}

// Merge additions from other tabs without writing an old catalog over a newer one.
export async function addToCatalog(profile, append) {
  const { id, catalog } = profile;
  for (;;) {
    const saved = await get(id);
    const data = await unseal(catalog, id, saved.encrypted);
    append(data.folders);
    const encrypted = await seal(catalog, id, data);
    let committed = false;
    await update(id, current => {
      if (current.encrypted.iv !== saved.encrypted.iv) return current;
      committed = true;
      return { ...saved, encrypted };
    });
    if (committed) return data.folders;
  }
}
