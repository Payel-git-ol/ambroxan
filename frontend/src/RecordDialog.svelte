<script>
  import { tick, untrack } from 'svelte';
  import ArrowRight from '@lucide/svelte/icons/arrow-right';
  import Check from '@lucide/svelte/icons/check';
  import Copy from '@lucide/svelte/icons/copy';
  import Eye from '@lucide/svelte/icons/eye';
  import EyeOff from '@lucide/svelte/icons/eye-off';
  import Lock from '@lucide/svelte/icons/lock-keyhole';
  import Pencil from '@lucide/svelte/icons/pencil';
  import Plus from '@lucide/svelte/icons/plus';
  import Trash from '@lucide/svelte/icons/trash-2';
  import Dialog from './Dialog.svelte';
  import { create, open, save } from './api.js';

  let { profile, recordId, addRow, close, sharedFields = null } = $props();
  let step = $state(untrack(() => sharedFields ? 'view' : recordId ? 'password' : 'fields'));
  let fields = $state([{ name: '', value: '' }]);
  let password = $state('');
  let place = $state('Основное');
  let busy = $state(false);
  let error = $state('');
  let unlocked = $state.raw(untrack(() => sharedFields ? { fields: sharedFields } : null));
  let visible = $state({});
  let edited = $state([]);
  let copied = $state('');
  let passwordInput = $state();
  const titles = $derived({
    fields: 'Новая запись', password: recordId ? 'Открыть запись' : 'Защита записи',
    view: 'Содержимое записи', edit: 'Изменить значения',
  });

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    error = '';
    if (step === 'fields') {
      const names = fields.map(f => f.name.trim());
      if (names.some(name => !name) || new Set(names).size !== names.length) {
        error = 'Укажите разные непустые названия ключей.';
        return;
      }
      fields.forEach((f, index) => f.name = names[index]);
      step = 'password';
      await tick();
      passwordInput.focus();
      return;
    }

    busy = true;
    try {
      if (step === 'edit') {
        await save(unlocked, edited);
        close();
      } else if (recordId) {
        unlocked = await open(profile, recordId, password, place.trim(), () => window.confirm(
          'Старая запись не привязана к внешнему IP-адресу. Убедитесь, что вы в нужной сети. ' +
          'Перешифровать её для текущего внешнего IP-адреса? Из другой сети открыть её будет нельзя.'
        ));
        step = 'view';
      } else {
        const row = await create(profile, fields, password, place.trim());
        await addRow(row);
        close();
      }
    } catch (e) {
      error = e.message;
    } finally {
      password = '';
      busy = false;
    }
  }

  async function copy(value, label) {
    error = '';
    try {
      await navigator.clipboard.writeText(value);
      copied = label;
    } catch {
      error = 'Браузер запретил доступ к буферу обмена.';
    }
  }
</script>

<Dialog title={titles[step]} subtitle={recordId ? 'ID · ' + recordId.slice(0, 12) : ''} {busy} {close}>
  {#if step === 'view'}
    <div class="revealed">
      {#each unlocked.fields as field, i}
        <div>
          <div class="key">
            <strong>{field.name}</strong>
            <button class="icon" aria-label={'Скопировать ключ ' + field.name} onclick={() => copy(field.name, 'name' + i)}>
              {#if copied === 'name' + i}<Check />{:else}<Copy />{/if}
            </button>
          </div>
          <div class="value">
            <code class={{ mask: !visible[i] }}>{visible[i] ? field.value : '********'}</code>
            <button class="icon" aria-label={(visible[i] ? 'Скрыть ' : 'Показать ') + field.name}
              onclick={() => visible[i] = !visible[i]}>
              {#if visible[i]}<EyeOff />{:else}<Eye />{/if}
            </button>
            <button class="icon" aria-label={'Скопировать значение ' + field.name} onclick={() => copy(field.value, 'value' + i)}>
              {#if copied === 'value' + i}<Check />{:else}<Copy />{/if}
            </button>
          </div>
        </div>
      {/each}
    </div>
    <div class="actions">
      {#if !sharedFields}
        <button class="secondary" onclick={() => {
          edited = unlocked.fields.map(f => f.value);
          error = copied = '';
          visible = {};
          step = 'edit';
        }}><Pencil /> Изменить</button>
      {/if}
      <button class="primary" onclick={() => copy(unlocked.fields.map(f => f.name + '=' + f.value).join('\n'), 'all')}>
        {#if copied === 'all'}<Check /> Скопировано{:else}<Copy /> Скопировать всё{/if}
      </button>
    </div>
  {:else}
    <form onsubmit={submit} autocomplete="off">
      <fieldset disabled={busy}>
        {#if step === 'fields'}
          {#each fields as field, index (field)}
            <div class="field">
              <label>Ключ<input required placeholder="API_TOKEN" bind:value={field.name} /></label>
              <label>Значение<textarea required rows="1" placeholder="Введите значение" bind:value={field.value}></textarea></label>
              {#if fields.length > 1}
                <button class="icon" type="button" aria-label={'Удалить поле ' + (index + 1)}
                  onclick={() => fields.splice(index, 1)}><Trash /></button>
              {/if}
            </div>
          {/each}
          <button class="link" type="button" onclick={() => fields.push({ name: '', value: '' })}><Plus /> Добавить поле</button>
        {:else if step === 'password'}
          <label>{recordId ? 'Пароль записи' : 'Придумайте пароль записи'}
            <input type="password" required minlength="8" autocomplete="off" bind:this={passwordInput}
              placeholder={recordId ? 'Введите пароль записи' : 'Не менее 8 символов'} bind:value={password} />
          </label>
          <label>Место доступа<input required bind:value={place} /></label>
          <p class="hint">Место — условное название, без геолокации. Нужны те же место, устройство, ОС, браузер и внешний IP-адрес. Браузер проверяет адрес через ipify. Смена IP при подключении к VPN закроет доступ.</p>
        {:else}
          {#each unlocked.fields as field, i}
            <label>{field.name}<textarea required rows="2" bind:value={edited[i]}></textarea></label>
          {/each}
        {/if}
        <div class="actions">
          {#if step === 'password' && !recordId}
            <button class="secondary" type="button" onclick={() => { step = 'fields'; password = error = ''; }}>Назад</button>
          {:else}
            <button class="secondary" type="button" onclick={() => {
              if (step === 'edit') { step = 'view'; edited = []; error = ''; }
              else close();
            }}>Отмена</button>
          {/if}
          <button class="primary" disabled={step === 'password' && !place.trim()}>
            {#if busy}Подождите…
            {:else if step === 'fields'}Продолжить <ArrowRight />
            {:else if step === 'edit'}<Check /> Сохранить
            {:else}<Lock /> {recordId ? 'Открыть' : 'Зашифровать'}{/if}
          </button>
        </div>
      </fieldset>
    </form>
  {/if}
  {#if error}<p role="alert">{error}</p>{/if}
</Dialog>
