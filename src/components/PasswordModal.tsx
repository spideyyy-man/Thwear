import React, { useState } from 'react';
import { KeyboardAvoidingView, Modal, ScrollView, View } from 'react-native';
import { AppText, Button, Card, Rule, TextField, useReducedMotion } from './ui';
import { spacing, useTheme } from '../theme';
import { PASSWORD_MIN } from '../features/backup/crypto';

/**
 * Ask for a backup password. With `choosing`, the password is new: it may be left empty (no
 * protection) and must be typed twice.
 */
export function PasswordModal({
  visible,
  choosing,
  error,
  onSubmit,
  onClose,
}: {
  visible: boolean;
  choosing: boolean;
  /** Why the last password did not work. */
  error?: string;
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
      : first && first !== second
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
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: t.scrim }}>
       <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: spacing.xl }}>
        <Card style={{ gap: spacing.md, width: '100%', maxWidth: 480, alignSelf: 'center' }}>
          <View style={{ gap: spacing.sm }}>
            <AppText variant="heading" header>{choosing ? 'Protect this backup' : 'Backup password'}</AppText>
            <Rule />
          </View>
          <AppText variant="caption" color={t.muted}>
            {choosing
              ? 'Optional. Without a password anyone with the file can see your photos. A forgotten password cannot be recovered.'
              : 'This backup is password protected.'}
          </AppText>
          <View style={{ gap: spacing.sm }}>
            <TextField secure label="Password" value={first} onChangeText={setFirst} placeholder={choosing ? 'Password (optional)' : 'Password'} autoFocus />
            {choosing && first ? <TextField secure label="Repeat password" value={second} onChangeText={setSecond} placeholder="Repeat password" /> : null}
            <View accessibilityLiveRegion="polite">{problem ?? error ? <AppText variant="caption" color={t.warn}>{problem ?? error}</AppText> : null}</View>
          </View>
          <View style={{ gap: spacing.sm }}>
            <Button title={choosing && !first ? 'Back up without password' : 'Continue'} disabled={!!problem || (!choosing && !first)} onPress={() => done(true)} />
            <Button title="Cancel" variant="ghost" onPress={() => done(false)} />
          </View>
        </Card>
       </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}
