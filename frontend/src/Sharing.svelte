<script>
  import { onDestroy, onMount, untrack } from 'svelte';
  import Copy from '@lucide/svelte/icons/copy';
  import Approval from './Approval.svelte';
  import Dialog from './Dialog.svelte';
  import RecordDialog from './RecordDialog.svelte';
  import { host, sharedCatalog, visit as connect } from './sharing.js';

  let { profile, folders, active = $bindable(), visit } = $props();
  let owner = $state.raw(null);
  let queue = $state.raw([]);
  let link = $state('');
  let copied = $state(false);
  let copyError = $state(false);
  let pane = $state('');
  let invite = $state('');
  let guest = $state.raw(null);
  let name = $state(untrack(() => profile.email.split('@')[0].slice(0, 64)));
  let message = $state('');
  let pending = $state(false);
  let received = $state.raw(null);
  let destroyed = false;

  $effect(() => {
    owner?.sync(sharedCatalog(profile, folders));
  });

  function stop() {
    owner?.close();
    owner = null;
    queue = [];
    link = '';
    active = false;
    if (pane === 'link') pane = '';
  }

  export async function show() {
    pane = 'link';
    copyError = copied = false;
    if (active) return;
    active = true;
    try {
      const session = await host({
        ready: url => { if (owner === session) link = url; },
        request: request => {
          if (owner !== session) return;
          if (pane === 'link') pane = '';
          queue = [...queue, request];
        },
        leave: peer => queue = queue.filter(item => item.peer !== peer),
        disconnected() {
          if (owner !== session) return;
          stop();
          message = 'Общий доступ прерван.';
        },
      });
      if (destroyed || !active) session.close();
      else owner = session;
    } catch {
      stop();
      message = 'Не удалось открыть общий доступ.';
    }
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link);
      copyError = false;
      copied = true;
    } catch {
      copyError = true;
    }
  }

  async function answer(request, result) {
    if (queue[0] !== request) return;
    await owner.answer(request, result);
    queue = queue.filter(item => item !== request);
  }

  function leave() {
    guest?.close();
    guest = received = null;
    pending = false;
    visit(null);
  }

  function invitation() {
    const match = /^#share=([0-9a-f]{64})$/.exec(location.hash);
    if (!match) return;
    leave();
    invite = match[1];
    pane = 'invitation';
    message = '';
  }

  function join(event) {
    event.preventDefault();
    if (!name.trim()) return;
    pane = '';
    const session = connect(invite, name.trim(), {
      catalog(tree) {
        if (guest !== session) return;
        if (!tree) {
          leave();
          message = 'Владелец отклонил запрос доступа.';
        } else {
          if (!pending) message = '';
          visit(tree);
        }
      },
      result(id, fields) {
        if (guest !== session) return;
        pending = false;
        message = fields ? '' : 'Владелец отклонил копирование.';
        if (fields) received = { id, fields };
      },
      disconnected() {
        if (guest !== session) return;
        leave();
        message = 'Общий доступ закрыт или ссылка недействительна.';
      },
    });
    guest = session;
    message = 'Запрос доступа отправлен.';
  }

  export async function copy(id) {
    if (!guest || pending) return;
    pending = true;
    message = 'Запрос на копирование отправлен.';
    try {
      await guest.copy(id);
    } catch {
      leave();
      message = 'Не удалось отправить запрос.';
    }
  }

  onMount(invitation);
  onDestroy(() => {
    destroyed = true;
    owner?.close();
    guest?.close();
    guest = owner = null;
  });
</script>

<svelte:window onhashchange={invitation} />

{#if pane === 'link'}
  <Dialog title="Общий доступ" close={() => pane = ''}>
    <p>Отправьте ссылку гостю и оставьте вкладку открытой. Вы подтверждаете доступ к списку записей и каждое копирование отдельно.</p>
    <label>Ссылка для приглашения<input readonly value={link} placeholder="Подключение…" onclick={event => event.currentTarget.select()} /></label>
    {#if copyError}<p role="alert">Выделите ссылку и скопируйте её вручную.</p>{/if}
    <p class="hint">Гость увидит имя «{profile.email.split('@')[0]}» и названия всех ваших папок и таблиц.</p>
    <div class="actions">
      <button class="secondary" onclick={stop}>Закрыть доступ</button>
      <button class="primary" disabled={!link} onclick={copyLink}><Copy />{copied ? 'Скопировано' : 'Копировать ссылку'}</button>
    </div>
  </Dialog>
{:else if pane === 'invitation'}
  <Dialog title="Приглашение в хранилище" close={() => pane = ''}>
    <p>Владелец увидит ваше имя. Для копирования каждой записи понадобится его разрешение.</p>
    <form onsubmit={join}>
      <label>Ваше имя<input required maxlength="64" bind:value={name} /></label>
      <div class="actions">
        <button class="secondary" type="button" onclick={() => pane = ''}>Отмена</button>
        <button class="primary" disabled={!name.trim()}>Отправить запрос</button>
      </div>
    </form>
  </Dialog>
{/if}
{#if received}
  <RecordDialog recordId={received.id} sharedFields={received.fields} close={() => received = null} />
{/if}
{#if queue.length}
  {#key queue[0]}
    <Approval {profile} {folders} request={queue[0]} {answer} />
  {/key}
{:else if message}
  <div class="notice" role="status">
    <p>{message}</p>
    <div class="actions">
      {#if invite && !guest}
        <button class="secondary" onclick={invitation}>Повторить запрос</button>
      {/if}
      <button class="secondary" onclick={() => message = ''}>Понятно</button>
    </div>
  </div>
{/if}
