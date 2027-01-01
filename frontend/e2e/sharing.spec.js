import { test, expect } from '@playwright/test';
import { mockPublicIp } from './network.js';

test.use({ launchOptions: { executablePath: process.env.CHROMIUM_PATH } });

const origin = 'http://127.0.0.1:8080';
const button = (page, name) => page.getByRole('button', { name, exact: true });
const click = (page, name) => button(page, name).first().click();
const label = (page, name) => page.getByLabel(name, { exact: true });

async function login(page, url, name) {
  await page.goto(url);
  await label(page, 'Электронная почта').fill(name + '@example.test');
  await label(page, 'Пароль профиля').fill('synthetic-' + name);
  await click(page, 'Войти');
  await expect(button(page, 'Sharing')).toBeVisible();
}

test('each guest needs access and separate approval for every copy', async ({ page: owner, browser }) => {
  const guest = await browser.newPage();
  const network = await mockPublicIp(owner);
  const errors = [];
  const frames = [];
  for (const page of [owner, guest]) {
    page.on('pageerror', e => errors.push(e.message));
    page.on('websocket', ws => ws.on('framesent', frame => frames.push(frame.payload)));
  }
  await guest.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
  await login(owner, origin, 'first-owner');
  const create = async (action, name) => {
    await click(owner, action);
    await label(owner, 'Название').fill(name);
    await click(owner, 'Создать');
  };
  await create('Новая папка', 'Private folder');
  await create('Новая таблица', 'Shared table');
  await click(owner, 'Новая запись');
  await label(owner, 'Ключ').fill('PRIVATE_KEY');
  await label(owner, 'Значение').fill('only-approved');
  await click(owner, 'Продолжить');
  await label(owner, 'Придумайте пароль записи').fill('owner-record');
  await click(owner, 'Зашифровать');
  await expect(owner.getByRole('dialog')).toHaveCount(0);
  await click(owner, 'Sharing');
  const link = label(owner, 'Ссылка для приглашения');
  await expect(link).toHaveValue(/#share=[a-f0-9]{64}$/);
  const url = await link.inputValue();

  await login(guest, url, 'second-guest');
  await label(guest, 'Ваше имя').fill('Demo Guest');
  await click(guest, 'Отправить запрос');
  const notice = owner.locator('.notice');
  await expect(notice).toContainText('Demo Guest');
  await expect(notice).toContainText('Запрос доступа');
  const box = await notice.boundingBox();
  expect(box.x).toBeGreaterThan(owner.viewportSize().width / 2);
  expect(box.y).toBeGreaterThan(owner.viewportSize().height / 2);
  await expect(guest.locator('body')).not.toContainText('Private folder');
  await click(owner, 'Отклонить');
  await expect(guest.getByRole('status')).toContainText('отклонил запрос');
  await click(guest, 'Повторить запрос');
  await click(guest, 'Отправить запрос');
  await click(owner, 'Принять');

  const tree = guest.getByRole('navigation');
  await expect(tree).toContainText('Общие · first-owner');
  await expect(tree).toContainText('Private folder');
  await expect(tree).toContainText('Shared table');
  await expect(guest.locator('tbody')).toContainText('********');
  await expect(guest.locator('body')).not.toContainText(/PRIVATE_KEY|only-approved/);
  await expect(button(guest, 'Новая запись')).toHaveCount(0);
  await create('Новая папка', 'Another folder');
  await expect(tree).toContainText('Another folder');

  await click(guest, 'Скопировать');
  await expect(notice).toContainText('Запрос на копирование');
  await expect(notice).toContainText('Shared table');
  await expect(notice).toContainText('Demo Guest');
  await click(owner, 'Отклонить');
  await expect(guest.getByRole('status')).toContainText('отклонил копирование');
  await expect(guest.getByRole('dialog')).toHaveCount(0);

  // Two approved guests request the same row. A disconnect while the
  // owner is typing must also discard the old request's password.
  const other = await browser.newPage();
  await login(other, url, 'other-guest');
  await click(other, 'Отправить запрос');
  await expect(notice).toContainText('other-guest');
  await click(owner, 'Принять');
  await click(other, 'Скопировать');
  await expect(notice).toContainText('other-guest');
  await label(owner, 'Пароль записи').fill('discard-this');
  await click(guest, 'Скопировать');
  await other.close();
  await expect(notice).toContainText('Demo Guest');
  await expect(label(owner, 'Пароль записи')).toHaveValue('');
  await label(owner, 'Пароль записи').fill('wrong-pass');
  await click(owner, 'Принять');
  await expect(owner.getByRole('alert')).toContainText('Не удалось расшифровать');
  await expect(guest.getByRole('dialog')).toHaveCount(0);
  network.ip = '198.51.100.42';
  await label(owner, 'Пароль записи').fill('owner-record');
  await click(owner, 'Принять');
  await expect(label(owner, 'Пароль записи')).toHaveValue('');
  await expect(owner.getByRole('alert')).toContainText('Не удалось расшифровать');
  await expect(guest.getByRole('dialog')).toHaveCount(0);
  network.ip = '192.0.2.21';
  await label(owner, 'Пароль записи').fill('owner-record');
  await click(owner, 'Принять');
  await expect(guest.locator('dialog code')).toHaveText('********');
  await expect(owner.getByRole('dialog')).toHaveCount(0);
  await expect(owner.locator('body')).not.toContainText(/PRIVATE_KEY|only-approved/);
  await expect(button(guest, 'Изменить')).toHaveCount(0);
  await click(guest, 'Показать PRIVATE_KEY');
  await expect(guest.locator('dialog code')).toHaveText('only-approved');
  await click(guest, 'Скопировать всё');
  await expect.poll(() => guest.evaluate(() => navigator.clipboard.readText())).toBe('PRIVATE_KEY=only-approved');
  await click(guest, 'Закрыть');
  await click(guest, 'Скопировать');
  await expect(notice).toContainText('Запрос на копирование');
  await expect(guest.getByRole('dialog')).toHaveCount(0);

  await click(owner, 'Sharing');
  await click(owner, 'Закрыть доступ');
  await expect(tree).not.toContainText('Shared table');
  await expect(guest.getByRole('status')).toContainText('Общий доступ закрыт');
  await expect(notice).toHaveCount(0);
  await click(guest, 'Повторить запрос');
  await click(guest, 'Отправить запрос');
  await expect(guest.getByRole('status')).toContainText('ссылка недействительна');
  await guest.close();
  expect(errors).toEqual([]);
  expect(frames.length).toBeGreaterThan(10);
  expect(frames.join('')).not.toMatch(/first-owner|second-guest|Demo Guest|Private folder|Shared table|PRIVATE_KEY|only-approved|owner-record/);
});
