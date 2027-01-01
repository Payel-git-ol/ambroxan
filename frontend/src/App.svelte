<script>
  import Layers from '@lucide/svelte/icons/layers';
  import Lock from '@lucide/svelte/icons/lock-keyhole';
  import Menu from '@lucide/svelte/icons/panel-left';
  import Auth from './Auth.svelte';
  import Workspace from './Workspace.svelte';

  let account = $state.raw(null);
  let menu = $state(false);

  function lock() {
    account = null;
    menu = false;
  }
</script>

<svelte:window onpagehide={lock} />
<header>
  {#if account}
    <button class="icon mobile" aria-label="Папки" onclick={() => menu = !menu}><Menu /></button>
  {/if}
  <div class="brand"><span><Layers size={21} /></span> Ambroxan</div>
  {#if account}
    <button class="lock" onclick={lock} aria-label="Заблокировать"><Lock /><span>Заблокировать</span></button>
  {/if}
  <img src="/ambroxan.png" alt="Логотип Ambroxan" />
</header>
{#if account}
  <Workspace profile={account} bind:menu />
{:else}
  <Auth enter={profile => account = profile} />
{/if}
