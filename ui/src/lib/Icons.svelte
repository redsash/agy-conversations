<script lang="ts">
  interface Props {
    name:
      | 'search'
      | 'refresh'
      | 'sun'
      | 'moon'
      | 'list'
      | 'graph'
      | 'check-square'
      | 'branch'
      | 'handoff'
      | 'copy'
      | 'spark'
      | 'plus'
      | 'trash'
      | 'x'
      | 'link'
      | 'folder'
      | 'pin'
      | 'arrow-right'
      | 'fit'
      | 'check'
      | 'book';
    size?: number;
  }

  let { name, size = 14 }: Props = $props();
</script>

<svg
  width={size}
  height={size}
  viewBox="0 0 16 16"
  fill="none"
  stroke="currentColor"
  stroke-width="1.5"
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
  style="flex-shrink:0"
>
  {#if name === 'search'}
    <circle cx="7" cy="7" r="4.5" />
    <path d="M10.5 10.5L14 14" />
  {:else if name === 'refresh'}
    <path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9L14 6" />
    <path d="M14 2.5V6h-3.5" />
  {:else if name === 'sun'}
    <circle cx="8" cy="8" r="2.7" />
    <path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M12.6 3.4l-1.1 1.1M4.5 11.5l-1.1 1.1" />
  {:else if name === 'moon'}
    <path d="M13.2 9.6A5.5 5.5 0 0 1 6.4 2.8a5.5 5.5 0 1 0 6.8 6.8Z" />
  {:else if name === 'list'}
    <path d="M2.5 4h11M2.5 8h11M2.5 12h7" />
  {:else if name === 'graph'}
    <circle cx="3.5" cy="4" r="1.8" />
    <circle cx="12.5" cy="4" r="1.8" />
    <circle cx="8" cy="12" r="1.8" />
    <path d="M5.3 4h5.4M4.4 5.5l2.7 4.9M11.6 5.5l-2.7 4.9" />
  {:else if name === 'check-square'}
    <rect x="2.2" y="2.2" width="11.6" height="11.6" rx="2" />
    <path d="M5.2 8.2l2 2 3.8-4.2" />
  {:else if name === 'branch'}
    <circle cx="4.5" cy="3.5" r="1.6" />
    <circle cx="4.5" cy="12.5" r="1.6" />
    <circle cx="12" cy="5.5" r="1.6" />
    <path d="M4.5 5.1v5.8M12 7.1c0 2.5-3 2.7-7.5 3.8" />
  {:else if name === 'handoff'}
    <path d="M2.5 8h10M9 4.5L12.5 8 9 11.5" />
    <path d="M2.5 3.5v9" />
  {:else if name === 'copy'}
    <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
    <path d="M3.5 10.5H3a1.5 1.5 0 0 1-1.5-1.5V3A1.5 1.5 0 0 1 3 1.5h6A1.5 1.5 0 0 1 10.5 3v.5" />
  {:else if name === 'spark'}
    <path d="M8 1.5l1.6 4.4L14 7.5l-4.4 1.6L8 13.5l-1.6-4.4L2 7.5l4.4-1.6L8 1.5Z" />
  {:else if name === 'plus'}
    <path d="M8 3v10M3 8h10" />
  {:else if name === 'trash'}
    <path d="M2.5 4h11M6 4V2.5h4V4M4 4l.6 9.2a1 1 0 0 0 1 .8h4.8a1 1 0 0 0 1-.8L12 4" />
  {:else if name === 'x'}
    <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" />
  {:else if name === 'link'}
    <path d="M6.7 9.3a3 3 0 0 0 4.2 0l2-2a3 3 0 0 0-4.2-4.2l-1 1" />
    <path d="M9.3 6.7a3 3 0 0 0-4.2 0l-2 2a3 3 0 0 0 4.2 4.2l1-1" />
  {:else if name === 'folder'}
    <path d="M1.8 4a1.2 1.2 0 0 1 1.2-1.2h3.2l1.4 1.5h5.4A1.2 1.2 0 0 1 14.2 5.5v6.5a1.2 1.2 0 0 1-1.2 1.2H3a1.2 1.2 0 0 1-1.2-1.2V4Z" />
  {:else if name === 'pin'}
    <path d="M9.5 2.5l4 4-1.5 1.5-1.2-.5-2.8 2.8.5 1.7-1.4 1.4-2.5-2.5L2 13.5l2.6-2.6-2.5-2.5L3.5 7l1.7.5 2.8-2.8-.5-1.2L9.5 2.5Z" />
  {:else if name === 'arrow-right'}
    <path d="M3 8h10M9 4l4 4-4 4" />
  {:else if name === 'fit'}
    <path d="M2 5.5V2h3.5M14 5.5V2h-3.5M2 10.5V14h3.5M14 10.5V14h-3.5" />
  {:else if name === 'check'}
    <path d="M3 8.2l3.2 3.2L13 4.6" />
  {:else if name === 'book'}
    <path d="M3 2.8A1.5 1.5 0 0 1 4.5 1.5h8.5v13H4.5A1.5 1.5 0 0 1 3 13V2.8Z" />
    <path d="M3 12a1.5 1.5 0 0 1 1.5-1.5H13" />
  {/if}
</svg>
