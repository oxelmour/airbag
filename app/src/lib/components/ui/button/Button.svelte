<script lang="ts">
  import { cn } from "$lib/utils";
  import type { Snippet } from "svelte";
  import type { HTMLAnchorAttributes, HTMLButtonAttributes } from "svelte/elements";

  // "ghost" and "outline" are the shadcn-svelte variants used by the
  // registry components (dialog close, select trigger, ...).
  export type ButtonVariant = "primary" | "secondary" | "gold" | "ghost" | "outline";

  type Props = {
    variant?: ButtonVariant;
    href?: string;
    type?: "button" | "submit" | "reset";
    disabled?: boolean;
    onclick?: (event: MouseEvent) => void;
    class?: string;
    children: Snippet;
  } & Omit<HTMLButtonAttributes, "class" | "type" | "onclick" | "children"> &
    Omit<HTMLAnchorAttributes, "class" | "href" | "onclick" | "children">;

  let {
    variant = "primary",
    href,
    type = "button",
    disabled = false,
    onclick,
    class: className,
    children,
    ...rest
  }: Props = $props();

  const styles = {
    primary: "bg-primary text-on-primary hover:bg-[#242424] dark:hover:bg-[#d4d4d4]",
    secondary: "bg-background text-foreground border border-border hover:bg-surface",
    gold: "bg-gold text-on-gold hover:brightness-95",
    ghost: "bg-transparent text-foreground hover:bg-surface",
    outline: "bg-background text-foreground border border-border hover:bg-surface",
  } as const;
</script>

{#if href}
  <a
    {href}
    class={cn(
      "inline-flex h-12 w-full items-center justify-between gap-3 px-3.5 py-2 text-base font-medium md:h-9 md:w-auto md:text-sm",
      styles[variant],
      disabled && "pointer-events-none opacity-50",
      className,
    )}
    aria-disabled={disabled}
    onclick={disabled ? undefined : onclick}
    {...rest}
  >
    <span class="truncate">{@render children()}</span>
    <svg
      class="size-2.5 shrink-0"
      viewBox="0 0 5 10"
      aria-hidden="true"
      fill="currentColor"
    >
      <path d="M0 0 L5 5 L0 10 Z" />
    </svg>
  </a>
{:else}
  <button
    {type}
    {disabled}
    onclick={onclick}
    class={cn(
      "inline-flex h-12 w-full cursor-pointer items-center justify-between gap-3 px-3.5 py-2 text-base font-medium md:h-9 md:w-auto md:text-sm",
      styles[variant],
      disabled && "cursor-not-allowed opacity-50",
      className,
    )}
    {...rest}
  >
    <span class="truncate">{@render children()}</span>
    <svg
      class="size-2.5 shrink-0"
      viewBox="0 0 5 10"
      aria-hidden="true"
      fill="currentColor"
    >
      <path d="M0 0 L5 5 L0 10 Z" />
    </svg>
  </button>
{/if}
