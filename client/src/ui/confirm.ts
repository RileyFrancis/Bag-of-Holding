// ─── confirm.ts ───
// Yes/no questions and notices for the web build, through the browser's own dialogs
// (react-native-web's Alert does nothing). confirm.native.ts is the phone version.

// Asks a yes/no question; resolves true when the user confirms.
export function confirmAction(message: string, _confirmLabel: string): Promise<boolean> {
  return Promise.resolve(window.confirm(message));
}

// Shows a message the user only has to acknowledge.
export function showNotice(message: string): void {
  window.alert(message);
}
