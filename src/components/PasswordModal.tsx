import React, { useState } from 'react';
import { Modal, View } from 'react-native';
import { AppText, Button, Card, TextField, useReducedMotion } from './ui';
import { spacing, useTheme } from '../theme';
import { PASSWORD_MIN } from '../features/backup/crypto';

/**
 * Ask for a backup password. With `choosing`, the password is new: it may be left empty (no
 * protection) and must be typed twice.
 */
export function PasswordModal({
  visible,
  choosing,
  onSubmit,
  onClose,
}: {
  visible: boolean;
  choosing: boolean;
  onSubmit: (password: string) => void;
  onClose: () => void;
}) {
  const t = useTheme();
  const reducedMotion = useReducedMotion();
  const [first, setFirst] = useState('');
  const [second, setSecond] = useState('');
  const problem = !choosing
    ? null
    : first && first.length < PASSWORD_MIN
      ? `Use at least ${PASSWORD_MIN} characters.`
      : first !== second
        ? 'The two entries differ.'
        : null;

  function done(submit: boolean) {
    const password = first;
    setFirst('');
    setSecond('');
    if (submit) onSubmit(password);
    else onClose();
  }

  return (
    <Modal visible={visible} transparent animationType={reducedMotion ? 'none' : 'fade'} onRequestClose={() => done(false)}>
      <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', padding: spacing.xl }}>
        <Card style={{ gap: spacing.md }}>
          <AppText variant="heading">{choosing ? 'Protect this backup' : 'Backup password'}</AppText>
          <AppText variant="caption" color={t.muted}>
            {choosing
              ? 'Optional. Without a password anyone with the file can see your photos. A forgotten password cannot be recovered.'
              : 'This backup is password protected.'}
          </AppText>
          <TextField secure label="Password" value={first} onChangeText={setFirst} placeholder={choosing ? 'Password (optional)' : 'Password'} autoFocus />
          {choosing && first ? <TextField secure label="Repeat password" value={second} onChangeText={setSecond} placeholder="Repeat password" /> : null}
          {problem ? <AppText variant="caption" color={t.warn}>{problem}</AppText> : null}
          <Button title={choosing && !first ? 'Back up without password' : 'Continue'} disabled={!!problem || (!choosing && !first)} onPress={() => done(true)} />
          <Button title="Cancel" variant="ghost" onPress={() => done(false)} />
        </Card>
      </View>
    </Modal>
  );
}
