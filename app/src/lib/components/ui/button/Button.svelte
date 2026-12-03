<script lang="ts">
  import { cn } from "$lib/utils";
  import type { Snippet } from "svelte";
  import type { HTMLAnchorAttributes, HTMLButtonAttributes } from "svelte/elements";

  // "ghost" and "outline" are the shadcn-svelte variants used by the
  // registry components (dialog close, select trigger, ...).
  export type ButtonVariant = "primary" | "secondary" | "gold" | "ghost" | "outline";

  // "icon-sm" is the shadcn-svelte size used by dialog/sheet close buttons.
  // Icon buttons render without the Airbag chevron.
  export type ButtonSize = "default" | "icon-sm";

  type Props = {
    variant?: ButtonVariant;
    size?: ButtonSize;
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
    size = "default",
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
      size === "icon-sm"
        ? "inline-flex size-7 items-center justify-center"
        : "inline-flex h-12 w-full items-center justify-between gap-3 px-3.5 py-2 text-base font-medium md:h-9 md:w-auto md:text-sm",
      styles[variant],
      disabled && "pointer-events-none opacity-50",
      className,
    )}
    aria-disabled={disabled}
    onclick={disabled ? undefined : onclick}
    {...rest}
  >
    <span class="truncate">{@render children()}</span>
    {#if size !== "icon-sm"}
      <svg
        class="size-2.5 shrink-0"
        viewBox="0 0 5 10"
        aria-hidden="true"
        fill="currentColor"
      >
        <path d="M0 0 L5 5 L0 10 Z" />
      </svg>
    {/if}
  </a>
{:else}
  <button
    {type}
    {disabled}
    onclick={onclick}
    class={cn(
      size === "icon-sm"
        ? "inline-flex size-7 cursor-pointer items-center justify-center"
        : "inline-flex h-12 w-full cursor-pointer items-center justify-between gap-3 px-3.5 py-2 text-base font-medium md:h-9 md:w-auto md:text-sm",
      styles[variant],
      disabled && "cursor-not-allowed opacity-50",
      className,
    )}
    {...rest}
  >
    <span class="truncate">{@render children()}</span>
    {#if size !== "icon-sm"}
      <svg
        class="size-2.5 shrink-0"
        viewBox="0 0 5 10"
        aria-hidden="true"
        fill="currentColor"
      >
        <path d="M0 0 L5 5 L0 10 Z" />
      </svg>
    {/if}
  </button>
{/if}
