<script>
  import { untrack } from 'svelte';
  import Folder from '@lucide/svelte/icons/folder';
  import FolderOpen from '@lucide/svelte/icons/folder-open';
  import FolderPlus from '@lucide/svelte/icons/folder-plus';
  import Table from '@lucide/svelte/icons/table-2';
  import Chevron from '@lucide/svelte/icons/chevron-right';
  import Plus from '@lucide/svelte/icons/plus';
  import Copy from '@lucide/svelte/icons/copy';
  import Lock from '@lucide/svelte/icons/lock-keyhole';
  import Shield from '@lucide/svelte/icons/shield-check';
  import Dialog from './Dialog.svelte';
  import RecordDialog from './RecordDialog.svelte';
  import { addToCatalog } from './profile.js';

  let { profile, menu = $bindable() } = $props();
  let folders = $state.raw(untrack(() => profile.folders));
  let folderId = $state(untrack(() => folders[0]?.id));
  let tableId = $state(untrack(() => folders[0]?.tables[0]?.id));
  let folder = $derived(folders.find(f => f.id === folderId));
  let table = $derived(folder?.tables.find(t => t.id === tableId));
  let columns = $derived(table?.rows.reduce((max, row) => Math.max(max, row.count), 0));
  let collapsed = $state({});
  let dialog = $state('');
  let name = $state('');
  let busy = $state(false);
  let error = $state('');
  let recordId = $state('');

  function select(f, t) {
    folderId = f.id;
    tableId = t?.id;
    menu = false;
  }

  function start(action, id = '') {
    error = name = '';
    recordId = id;
    dialog = action;
  }

  async function submitName(event) {
    event.preventDefault();
    if (busy || !name.trim()) return;
    busy = true;
    const item = { name: name.trim(), id: crypto.randomUUID() };
    const creatingFolder = dialog === 'folder';
    try {
      folders = await addToCatalog(profile, list => {
        if (creatingFolder) list.push({ ...item, tables: [] });
        else list.find(f => f.id === folderId).tables.push({ ...item, rows: [] });
      });
      if (creatingFolder) select(item);
      else {
        collapsed[folderId] = false;
        select(folder, item);
      }
      dialog = '';
    } catch {
      error = 'Не удалось сохранить изменения в браузере.';
    } finally {
      busy = false;
    }
  }

  async function addRow(row) {
    folders = await addToCatalog(profile, list => {
      const target = list.find(f => f.id === folderId).tables.find(t => t.id === tableId);
      target.rows.push(row);
    });
  }
</script>

<div class="workspace">
  {#if menu}
    <button class="scrim mobile" aria-label="Закрыть меню" onclick={() => menu = false}></button>
  {/if}
  <aside class={{ visible: menu }}>
    <div class="side-title">
      <h2>Папки</h2>
      <button class="icon" aria-label="Новая папка" title="Новая папка" onclick={() => start('folder')}><FolderPlus /></button>
    </div>
    <nav aria-label="Папки и таблицы">
      {#each folders as f (f.id)}
        <div class="folder">
          <button class="tree" aria-expanded={!collapsed[f.id]} onclick={() => {
            collapsed[f.id] = !collapsed[f.id];
            if (!f.tables.length) select(f);
          }}>
            <Chevron size={14} class={collapsed[f.id] ? '' : 'down'} />
            {#if collapsed[f.id]}<Folder />{:else}<FolderOpen />{/if}
            <span>{f.name}</span>
          </button>
          <button class="icon" title="Новая таблица" aria-label={'Новая таблица в папке ' + f.name}
            onclick={() => { select(f); start('table'); }}><Plus /></button>
        </div>
        {#if !collapsed[f.id]}
          <div class="files">
            {#each f.tables as t (t.id)}
              <button class="tree" aria-current={t.id === tableId} onclick={() => select(f, t)}>
                <Table /><span>{t.name}</span>
              </button>
            {:else}
              <button class="tree muted" onclick={() => { select(f); start('table'); }}>
                <Plus /> Новая таблица
              </button>
            {/each}
          </div>
        {/if}
      {:else}
        <button class="tree muted" onclick={() => start('folder')}><Plus /> Создать папку</button>
      {/each}
    </nav>
    <div class="user">
      <b>{profile.email.slice(0, 1).toUpperCase()}</b>
      <div><strong>{profile.email}</strong><small>Локальный профиль</small></div>
    </div>
  </aside>

  <main class="content">
    {#if folder}
      <div class="crumb"><Folder /> <span>{folder.name}</span>{#if table}<Chevron size={14} /><Table /> <span>{table.name}</span>{/if}</div>
    {/if}
    {#if table}
      <div class="toolbar">
        <h1>{table.name} <span class="count">{table.rows.length}</span></h1>
        <button class="primary" onclick={() => start('record')}><Plus /> Новая запись</button>
      </div>
      {#if table.rows.length}
        <div class="grid">
          <table>
            <thead>
              <tr>
                <th>Действие</th><th>ID</th>
                {#each Array(columns) as _, i}<th><Lock size={13} /> Поле {i + 1}</th>{/each}
              </tr>
            </thead>
            <tbody>
              {#each table.rows as row (row.id)}
                <tr>
                  <td><button class="copy" onclick={() => start('record', row.id)}><Copy size={15} /> Скопировать</button></td>
                  <td><code>{row.id.slice(0, 12)}</code></td>
                  {#each Array(columns) as _, i}
                    <td class="mask">{i < row.count ? '********' : ''}</td>
                  {/each}
                </tr>
              {/each}
            </tbody>
          </table>
          <button class="more" onclick={() => start('record')}><Plus /> Добавить запись</button>
        </div>
        <p class="note"><Shield /> Названия и значения полей скрыты. Для доступа нужен пароль записи.</p>
      {:else}
        <div class="empty"><span><Lock /></span><h2>Пока нет записей</h2>
          <p>Добавьте первую запись с одним или несколькими полями.</p>
        </div>
      {/if}
    {:else}
      <div class="empty">
        <span>{#if folder}<Table />{:else}<FolderPlus />{/if}</span>
        <h2>{folder ? 'Создайте таблицу' : 'Создайте первую папку'}</h2>
        <p>{folder ? 'В таблице можно хранить записи с разными наборами полей.' : 'Объединяйте таблицы с секретами в папки по проектам.'}</p>
        <button class="primary" onclick={() => start(folder ? 'table' : 'folder')}>
          <Plus /> {folder ? 'Новая таблица' : 'Новая папка'}
        </button>
      </div>
    {/if}
  </main>
</div>

{#if dialog === 'record'}
  <RecordDialog {profile} {recordId} {addRow} close={() => dialog = ''} />
{:else if dialog}
  <Dialog title={dialog === 'folder' ? 'Новая папка' : 'Новая таблица'} {busy} close={() => dialog = ''}>
    <form onsubmit={submitName}>
      <label>Название<input required bind:value={name} placeholder={dialog === 'folder' ? 'Например, Инфраструктура' : 'Например, Серверы'} /></label>
      {#if error}<p role="alert">{error}</p>{/if}
      <div class="actions">
        <button type="button" class="secondary" disabled={busy} onclick={() => dialog = ''}>Отмена</button>
        <button class="primary" disabled={busy || !name.trim()}>Создать</button>
      </div>
    </form>
  </Dialog>
{/if}
