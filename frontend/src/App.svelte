<script>
  import Lock from '@lucide/svelte/icons/lock-keyhole';
  import Share from '@lucide/svelte/icons/share-2';
  import Menu from '@lucide/svelte/icons/panel-left';
  import Auth from './Auth.svelte';
  import Workspace from './Workspace.svelte';

  let account = $state.raw(null);
  let sharing = $state();
  let sharingActive = $state(false);
  let menu = $state(false);

  function lock() {
    account = null;
    menu = sharingActive = false;
  }
</script>

<svelte:window onpagehide={lock} />
<header>
  {#if account}
    <button class="icon mobile" aria-label="Папки" onclick={() => menu = !menu}><Menu /></button>
  {/if}
  <div class="brand">Ambroxan</div>
  {#if account}
    <button class="lock" aria-label="Sharing" aria-pressed={sharingActive} onclick={() => sharing?.show()}>
      <Share /><span>Sharing</span>
    </button>
    <button class="lock" onclick={lock} aria-label="Заблокировать"><Lock /><span>Заблокировать</span></button>
  {/if}
  <img src="/ambroxan.png" alt="Логотип Ambroxan" />
</header>
{#if account}
  <Workspace profile={account} bind:menu bind:sharing bind:sharingActive />
{:else}
  <Auth enter={profile => account = profile} />
{/if}
