import { test, expect } from '@playwright/test';
import { mockPublicIp } from './network.js';

test.use({ launchOptions: { executablePath: process.env.CHROMIUM_PATH } });

test('local sign-in, encrypted traffic, masked copy, edit and reauthentication', async ({ page, context }) => {
  const origin = 'http://127.0.0.1:8080';
  const network = await mockPublicIp(page);
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
  const requests = [];
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    if (request.url().startsWith(origin + '/api/')) requests.push(request.postDataJSON());
  });
  const button = name => page.getByRole('button', { name, exact: true }).first();
  const label = name => page.getByLabel(name, { exact: true });
  const email = 'sample@example.test';
  const credentials = async () => {
    await label('Электронная почта').fill(email);
    await label('Пароль профиля').fill('synthetic-login');
  };

  await page.goto(origin);
  const header = page.locator('header');
  await expect(header.locator('img')).toHaveAttribute('src', '/ambroxan.png');
  await expect(header.locator('.brand svg, .brand img')).toHaveCount(0);
  await expect(button('Зарегистрироваться')).toHaveCount(0);
  await credentials();
  await button('Войти').click();
  await button('Новая папка').click();
  await label('Название').fill('Private folder');
  await button('Создать').click();
  await button('Новая таблица').click();
  await label('Название').fill('Demo table');
  await button('Создать').click();
  await button('Новая запись').click();
  await label('Ключ').fill('API_KEY');
  await label('Значение').fill('demo-value');
  await button('Добавить поле').click();
  await label('Ключ').last().fill('TOKEN');
  await label('Значение').last().fill('demo-token');
  await button('Продолжить').click();
  await label('Придумайте пароль записи').fill('record-pass');
  await button('Зашифровать').click();
  const row = page.getByRole('row').last();
  await expect(row).toContainText('********');
  await expect(row).not.toContainText(/API_KEY|demo-value|TOKEN|demo-token/);
  const id = await row.locator('code').innerText();

  await button('Скопировать').click();
  network.ip = '';
  await label('Пароль записи').fill('record-pass');
  await button('Открыть').click();
  await expect(page.getByRole('alert')).toContainText('Не удалось определить внешний IP');
  expect(requests).toHaveLength(2);

  network.ip = '198.51.100.42';
  await label('Пароль записи').fill('record-pass');
  await button('Открыть').click();
  await expect(page.getByRole('alert')).toContainText('Не удалось расшифровать');
  await expect(page.getByRole('dialog')).not.toContainText(/API_KEY|demo-value/);
  network.ip = '192.0.2.21';
  await label('Пароль записи').fill('wrong-password');
  await button('Открыть').click();
  await expect(page.getByRole('alert')).toContainText('Не удалось расшифровать');
  await label('Пароль записи').fill('record-pass');
  await button('Открыть').click();
  await expect(page.locator('dialog code').first()).toHaveText('********');
  await button('Показать API_KEY').click();
  await expect(page.locator('dialog code').first()).toHaveText('demo-value');
  await button('Скрыть API_KEY').click();
  await button('Скопировать значение TOKEN').click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('demo-token');
  await button('Изменить').click();
  await label('TOKEN').fill('edited-token');
  await button('Сохранить').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await button('Скопировать').click();
  await expect(label('Пароль записи')).toHaveValue('');

  await page.reload();
  await credentials();
  await label('Пароль профиля').fill('wrong-login');
  await button('Войти').click();
  await expect(page.getByRole('alert')).toContainText('Проверьте пароль');
  await credentials();
  await button('Войти').click();
  await expect(row.locator('code')).toHaveText(id);
  await button('Скопировать').click();
  await label('Пароль записи').fill('record-pass');
  await button('Открыть').click();
  await button('Скопировать всё').click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe('API_KEY=demo-value\nTOKEN=edited-token');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await button('Заблокировать').click();
  await expect(button('Войти')).toBeVisible();

  expect(requests).toHaveLength(9);
  const traffic = JSON.stringify(requests);
  for (const text of [email, 'synthetic-login', 'record-pass', 'wrong-password', 'Private folder',
    'Demo table', 'API_KEY', 'demo-value', 'TOKEN', 'demo-token', 'edited-token', 'Основное',
    '192.0.2.21', '198.51.100.42']) {
    expect(traffic).not.toContain(text);
  }
  expect(errors).toEqual([]);
});
