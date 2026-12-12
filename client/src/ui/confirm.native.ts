// ─── confirm.native.ts ───
// Yes/no questions and notices on iOS and Android, through the system alert.
import { Alert } from 'react-native';

// Asks a yes/no question; resolves true when the user confirms.
export function confirmAction(message: string, confirmLabel: string): Promise<boolean> {
  return new Promise(resolve => {
    Alert.alert(
      '',
      message,
      [
        { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
        { text: confirmLabel, style: 'destructive', onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}

// Shows a message the user only has to acknowledge.
export function showNotice(message: string): void {
  Alert.alert('', message);
}
