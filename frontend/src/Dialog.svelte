<script>
  import { onMount } from 'svelte';
  import X from '@lucide/svelte/icons/x';

  let { title, subtitle = '', close, children, busy } = $props();
  let dialog;
  onMount(() => {
    dialog.showModal();
    dialog.querySelector('input')?.focus();
    return () => dialog.close();
  });
</script>

<dialog bind:this={dialog} aria-labelledby="title" oncancel={event => {
  event.preventDefault();
  if (!busy) close();
}}>
  <div class="dialog-heading">
    <h2 id="title">{title}</h2>
    <button class="icon" aria-label="Закрыть" disabled={busy} onclick={close}><X /></button>
  </div>
  {#if subtitle}<p>{subtitle}</p>{/if}
  {@render children()}
</dialog>
