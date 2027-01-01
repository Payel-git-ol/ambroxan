<script>
  import ArrowRight from '@lucide/svelte/icons/arrow-right';
  import AtSign from '@lucide/svelte/icons/at-sign';
  import Lock from '@lucide/svelte/icons/lock-keyhole';
  import ShieldCheck from '@lucide/svelte/icons/shield-check';
  import { login } from './profile.js';

  let { enter } = $props();
  let register = $state(false);
  let email = $state('');
  let password = $state('');
  let error = $state('');
  let busy = $state(false);
  let active = true;
  const supported = crypto.subtle && Uint8Array.fromBase64 && indexedDB;

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    busy = true;
    error = '';
    try {
      const profile = await login(email, password, register);
      if (active) enter(profile);
    } catch (e) {
      error = e.message;
    } finally {
      busy = false;
      password = '';
    }
  }
</script>

<svelte:window onpagehide={() => { active = false; password = ''; }} onpageshow={() => active = true} />
<main class="welcome">
  <form class="auth" onsubmit={submit}>
    <div class="eyebrow"><ShieldCheck /> Личное хранилище</div>
    <h1>{register ? 'Создать профиль' : 'Вход в Ambroxan'}</h1>
    <p>{register ? 'Профиль останется в этом браузере. Восстановить пароль или данные после очистки браузера нельзя.' : 'Введите почту и пароль локального профиля.'}</p>
    <label>Электронная почта
      <span class="input"><AtSign /><input type="email" required autocomplete="username" placeholder="name@example.com" bind:value={email} /></span>
    </label>
    <label>Пароль профиля
      <span class="input"><Lock /><input type="password" required minlength="8" autocomplete={register ? 'new-password' : 'current-password'} placeholder={register ? 'Не менее 8 символов' : 'Введите пароль'} bind:value={password} /></span>
    </label>
    {#if !supported}
      <p role="alert">Откройте сервис в современном браузере через HTTPS или localhost.</p>
    {:else if error}
      <p role="alert">{error}</p>
    {/if}
    <button class="primary" disabled={busy || !supported}>
      {busy ? 'Подождите…' : register ? 'Создать профиль' : 'Войти'} <ArrowRight />
    </button>
    <div class="switch">
      {register ? 'Уже есть профиль?' : 'Впервые здесь?'}
      <button class="link" type="button" disabled={busy} onclick={() => {
        register = !register;
        password = error = '';
      }}>{register ? 'Войти' : 'Зарегистрироваться'}</button>
    </div>
  </form>
</main>
