import { attempt, bindLegacyCell, createCell, digest, editCell, environment, token, unlockCell } from './crypto.js';
import { publicIp } from './network.js';

async function post(path, body) {
  const response = await fetch('/api/' + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    credentials: 'omit', redirect: 'error',
  });
  if (response.status === 429) throw new Error('Запись временно заблокирована. Повторите попытку позже.');
  if (response.status === 409) throw new Error('Запись изменилась. Откройте её заново.');
  if (response.status === 413) throw new Error('Слишком большой объём данных в одной записи.');
  if (!response.ok) throw new Error('Сервис недоступен или запись не найдена.');
  if (response.status === 200) return response.json();
}

export async function create(profile, fields, password, place) {
  const receipt = token();
  const id = await digest(receipt);
  const network = await post('context', { id });
  const factors = { network, publicIp: await publicIp(), password, place, system: environment() };
  await post('cells', await createCell(profile, receipt, factors, fields));
  return { id, count: fields.length };
}

export async function open(profile, id, password, place, confirmBinding) {
  const system = environment();
  // Lookup failures must not consume a decryption attempt.
  const ip = await publicIp();
  const envelope = await post('open', await attempt(profile, id, system));
  const factors = { network: envelope.network, publicIp: ip, password, place, system };
  const legacy = envelope.ip_bound === false;
  if (legacy) {
    if (!confirmBinding?.()) {
      throw new Error('Сначала откройте старую запись у владельца и привяжите её к внешнему IP-адресу.');
    }
    // The owner may have switched networks while the prompt was open.
    if (await publicIp() !== ip || await post('context', { id }) !== factors.network) {
      throw new Error('Сеть изменилась. Проверьте подключение и повторите привязку.');
    }
  }
  let cell, update;
  try {
    if (legacy) ({ cell, update } = await bindLegacyCell(profile, id, factors, envelope));
    else cell = await unlockCell(profile, id, factors, envelope);
  } catch {
    if (import.meta.env?.VITE_LOG_ERRORS === '1') console.warn('Record decryption failed');
    throw new Error('Не удалось расшифровать запись. Проверьте пароль, место, внешний IP-адрес, ОС и устройство.');
  }
  if (update) await post('update', update);
  await post('confirm', { receipt: cell.receipt, sequence: envelope.sequence });
  return cell;
}

export async function save(cell, values) {
  await post('update', await editCell(cell, values));
}
