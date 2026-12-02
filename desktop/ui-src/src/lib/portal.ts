// Move an element to the end of <body> while it is shown. A menu opened in
// the sidebar is drawn inside its scroll area otherwise, and WebKitGTK
// paints that area's scrollbar over it (#682).

/** Svelte action: `<div use:portal>`. */
export function portal(node: HTMLElement) {
  // Moving a node blurs what is focused in it (a menu focuses its first
  // item as it mounts): focus it again.
  const focused = document.activeElement;
  document.body.appendChild(node);
  if (focused instanceof HTMLElement && focused !== document.activeElement && node.contains(focused)) {
    focused.focus({ preventScroll: true });
  }
  return {
    destroy() {
      node.remove();
    },
  };
}
