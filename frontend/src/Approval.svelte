<script>
  import { open } from './api.js';
  import { findRecord, sharedCatalog } from './sharing.js';

  let { profile, folders, request, answer } = $props();
  let target = $derived(request.type === 'copy' && findRecord(folders, request.row));
  let password = $state('');
  let place = $state('Основное');
  let busy = $state(false);
  let error = $state('');

  async function decide(accept) {
    if (busy) return;
    busy = true;
    error = '';
    try {
      let result = null;
      if (accept && request.type === 'access') {
        result = sharedCatalog(profile, folders);
      } else if (accept && target) {
        const cell = await open(profile, target.id, password, place.trim());
        result = cell.fields;
      }
      await answer(request, result);
    } catch (e) {
      error = e.message;
    } finally {
      password = '';
      busy = false;
    }
  }
</script>

<form class="notice" autocomplete="off" onsubmit={event => { event.preventDefault(); decide(true); }}>
  <h2 aria-live="polite">{request.type === 'copy' ? 'Запрос на копирование' : 'Запрос доступа'}</h2>
  {#if request.type === 'access'}
    <p><strong><bdi>{request.name}</bdi></strong> хочет видеть ваши папки, таблицы и скрытые записи.</p>
    <p class="hint">Гость указал имя сам. Проверьте, кто отправил запрос.</p>
  {:else if target}
    <p><strong><bdi>{request.name}</bdi></strong> просит все поля записи</p>
    <p>{target.folder} / {target.table} · <code>{request.row}</code></p>
    <label>Пароль записи<input type="password" required minlength="8" bind:value={password} /></label>
    <label>Место доступа<input required bind:value={place} /></label>
    <p class="hint">При подтверждении браузер проверит ваш внешний IP-адрес через ipify.</p>
  {:else}
    <p>Не удалось однозначно определить запись.</p>
  {/if}
  {#if error}<p role="alert">{error}</p>{/if}
  <div class="actions">
    <button type="button" class="secondary" disabled={busy} onclick={() => decide(false)}>Отклонить</button>
    <button class="primary" disabled={busy || (request.type === 'copy' && (!target || !place.trim()))}>
      {busy ? 'Подождите…' : 'Принять'}
    </button>
  </div>
</form>
