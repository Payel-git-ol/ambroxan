import { attempt, createCell, digest, editCell, environment, token, unlockCell } from './crypto.js';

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
  const factors = { network, password, place, system: environment() };
  await post('cells', await createCell(profile, receipt, factors, fields));
  return { id, count: fields.length };
}

export async function open(profile, id, password, place) {
  const system = environment();
  const envelope = await post('open', await attempt(profile, id, system));
  const factors = { network: envelope.network, password, place, system };
  let cell;
  try {
    cell = await unlockCell(profile, id, factors, envelope);
  } catch {
    throw new Error('Не удалось расшифровать запись. Проверьте пароль, место, сеть и устройство.');
  }
  await post('confirm', { receipt: cell.receipt, sequence: envelope.sequence });
  return cell;
}

export async function save(cell, values) {
  await post('update', await editCell(cell, values));
}
